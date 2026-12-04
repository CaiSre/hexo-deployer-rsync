'use strict';

const color = require('picocolors');
const { spawn } = require('hexo-util');
const pathFn = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');


// Detect whether the rsync resolved via PATH is a Cygwin/MSYS2 build.
// Such builds expect POSIX-format askpass scripts, while native Windows
// OpenSSH can only execute batch scripts.
function isPosixRsync() {
  if (process.platform !== 'win32') return true;

  try {
    const rsyncPath = execFileSync('where.exe', ['rsync'], { encoding: 'utf8' })
      .split(/\r?\n/)[0].trim();
    const rsyncDir = pathFn.dirname(rsyncPath);
    return fs.existsSync(pathFn.join(rsyncDir, 'cygwin1.dll'))
      || fs.existsSync(pathFn.join(rsyncDir, 'msys-2.0.dll'));
  } catch {
    return false;
  }
}

// Environment variable the askpass script reads the passphrase from. The
// passphrase is handed to the rsync process tree through its environment and
// is never written to disk, so an interrupted deployment cannot leave it behind.
const PASSPHRASE_ENV = 'HEXO_RSYNC_PASSPHRASE';

// With SSH_ASKPASS_REQUIRE=force ssh hands every prompt to the askpass program,
// including the confirmation of an unknown host key. Answering that with the
// passphrase makes ssh ask again forever, so the script declines it instead
// and ssh fails with "Host key verification failed" as it would without askpass.
const ASKPASS_CONFIRM_MARKER = 'yes/no';

// Read the configured passphrase. A passphrase made of digits only arrives as
// a number from the YAML configuration, anything else is a configuration error.
function normalizePassphrase(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  throw new Error('deploy.passphrase must be a string');
}

function createAskpassScript(posix) {
  // The random suffix and the exclusive create flag keep a stale or pre-created
  // file from being picked up, which would redirect the passphrase prompt.
  const suffix = crypto.randomBytes(8).toString('hex');
  const scriptPath = pathFn.join(os.tmpdir(), `hexo-rsync-askpass-${process.pid}-${suffix}${posix ? '.sh' : '.cmd'}`);

  if (posix) {
    // POSIX shell script: works on Unix and with Cygwin/MSYS2 rsync/ssh on Windows.
    // The executable bit (mode 0700) is required by Cygwin execve.
    const script = '#!/bin/sh\n'
      + `case "$1" in *${ASKPASS_CONFIRM_MARKER}*) exit 1 ;; esac\n`
      + `printf '%s\\n' "$${PASSPHRASE_ENV}"\n`;
    fs.writeFileSync(scriptPath, script, { mode: 0o700, flag: 'wx' });
  } else {
    // Batch script: required by native Windows OpenSSH, which cannot exec shell scripts.
    // Delayed expansion prints the value verbatim; %VAR% would be parsed by cmd again.
    // The prompt arrives quoted, so its content is safe inside the echo.
    const script = '@echo off\r\n'
      + `echo %1| findstr /C:"${ASKPASS_CONFIRM_MARKER}" >nul && exit /b 1\r\n`
      + 'setlocal EnableDelayedExpansion\r\n'
      + `echo(!${PASSPHRASE_ENV}!\r\n`;
    fs.writeFileSync(scriptPath, script, { flag: 'wx' });
  }

  return scriptPath;
}

module.exports = function(args) {
  if (!args.host || !args.user || !args.root) {
    let help = '';

    help += 'You should configure deployment settings in _config.yml first!\n\n';
    help += 'Example:\n';
    help += '  deploy:\n';
    help += '    type: rsync\n';
    help += '    host: <host>\n';
    help += '    user: <user>\n';
    help += '    root: <root>\n';
    help += '    port: [port] # Default is 22\n';
    help += '    delete: [true|false] # Default is true\n';
    help += '    progress: [true|false] # Default is true\n';
    help += '    args: <rsync args>\n';
    help += '    rsh: <remote shell>\n';
    help += '    key: <key>\n';
    help += '    passphrase: <passphrase> # Passphrase of the SSH private key\n';
    help += '    verbose: [true|false] # Default is true\n';
    help += '    ignore_errors: [true|false] # Default is false\n';
    help += '    create_before_update: [true|false] # Default is false\n\n';
    help += 'For more help, you can check the docs: ' + color.underline('https://hexo.io/docs/deployment.html');

    console.log(help);
    return;
  }

  if (!Object.prototype.hasOwnProperty.call(args, 'delete')) args.delete = true;
  if (!Object.prototype.hasOwnProperty.call(args, 'verbose')) args.verbose = true;
  if (!Object.prototype.hasOwnProperty.call(args, 'progress')) args.progress = true;
  if (!Object.prototype.hasOwnProperty.call(args, 'ignore_errors')) args.ignore_errors = false;
  if (!Object.prototype.hasOwnProperty.call(args, 'create_before_update')) args.create_before_update = false;

  const params = [
    '-az',
    process.platform === 'win32' ? pathFn.basename(this.public_dir) + '/' : this.public_dir,
    args.user + '@' + args.host + ':' + args.root
  ];

  if (args.port && args.port > 0 && args.port < 65536) {
    params.splice(params.length - 2, 0, '-e');
    if (args.rsh) {
      if (args.key) {
        params.splice(params.length - 2, 0, `'${args.rsh}' -i ${args.key} -p ${args.port}`);
      } else {
        params.splice(params.length - 2, 0, `'${args.rsh}' -p ${args.port}`);
      }
    } else if (args.key) {
      params.splice(params.length - 2, 0, 'ssh -i ' + args.key + ' -p ' + args.port);
    } else {
      params.splice(params.length - 2, 0, 'ssh -p ' + args.port);
    }
  }

  if (args.verbose) params.unshift('-v');
  if (args.ignore_errors) params.unshift('--ignore-errors');
  if (args.delete) params.unshift('--delete');
  if (args.progress) params.unshift('--progress');
  if (args.args) params.unshift(...args.args.split(' '));

  const passphrase = normalizePassphrase(args.passphrase);

  const spawnOptions = { verbose: true };
  let askpassScriptPath;

  if (passphrase) {
    // The script is created only once the rsync arguments are assembled, so a
    // failure before this point cannot leave it behind.
    askpassScriptPath = createAskpassScript(isPosixRsync());
    spawnOptions.env = {
      ...process.env,
      SSH_ASKPASS: askpassScriptPath,
      SSH_ASKPASS_REQUIRE: 'force',
      DISPLAY: process.env.DISPLAY || 'dummy:0',
      [PASSPHRASE_ENV]: passphrase
    };
  }

  const cleanup = () => {
    if (askpassScriptPath) {
      try {
        fs.unlinkSync(askpassScriptPath);
      } catch (e) {
        // A file that is gone already was removed by something else; that must not
        // mask the original deployment error.
        if (e.code !== 'ENOENT') throw e;
      }

      askpassScriptPath = undefined;
    }
  };

  if (args.create_before_update) {
    // Create non-existing files before updating existing files.
    // New files may be large documents, images and media, and we want to upload them first before updating links to them in the existing pages.
    // Otherwise, the links may be updated first and temporarily point to new files that have not been uploaded yet.
    params.unshift('--ignore-existing');
    return spawn('rsync', [...params], spawnOptions).then(() => {
      params.shift();
      return spawn('rsync', [...params], spawnOptions);
    }).finally(cleanup);
  }
  return spawn('rsync', params, spawnOptions).finally(cleanup);
};
