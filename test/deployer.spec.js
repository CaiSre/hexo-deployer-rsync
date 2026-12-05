'use strict';

const { existsSync, readFileSync, unlinkSync } = require('node:fs');
const { writeFile, mkdir, rm } = require('node:fs/promises');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const pathFn = require('node:path');
const { expect } = require('chai');
const sinon = require('sinon');
const rewire = require('rewire');

const _testDir = 'tmp/_test/';

describe('deployer', () => {
  describe('dry-run', () => {
    let hexo, args;
    const baseDir = pathFn.resolve(_testDir);
    const publicDir = pathFn.resolve(baseDir, 'public');

    const argsDefault = { host: 'example.com', user: 'user', root: '/rootDir' };

    const deployer = rewire('../lib/deployer');
    const itPosix = process.platform === 'win32' ? it.skip : it;
    const itWindows = process.platform === 'win32' ? it : it.skip;
    const publicKeyOnly = '-o PreferredAuthentications=publickey';

    // The prompt OpenSSH shows for an encrypted private key, and the prompts it
    // shows for everything else: the fallback to password or keyboard-interactive
    // authentication, an unknown host key, or nothing at all. Windows OpenSSH asks
    // about the host key with two prompts of its own, and the first one has
    // several lines.
    const unlockPrompt = 'Enter passphrase for key \'/home/user/.ssh/id_ed25519\': ';
    const hostKeyNotice = 'The authenticity of host \'[127.0.0.1]:22995 ([127.0.0.1]:22995)\' can\'t be established.';
    const declinedPrompts = {
      password: 'user@example.com\'s password: ',
      'keyboard-interactive': '(user@example.com) Verification code: ',
      'keyboard-interactive (PAM)': 'Password: ',
      'host key confirmation': 'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
      'host key notice (Windows OpenSSH)': hostKeyNotice,
      'host key confirmation (Windows OpenSSH)': 'Please type \'yes\', \'no\' or the fingerprint: ',
      'multi-line prompt': `${hostKeyNotice}\nED25519 key fingerprint is SHA256:...`,
      empty: ''
    };

    // A declined prompt gets a non-zero exit and no output at all, so nothing that
    // could be mistaken for a password ever leaves the helper.
    const expectDeclined = answers => {
      for (const [name, answer] of Object.entries(answers)) {
        if (name !== 'unlock') expect(answer, name).to.deep.equal({ status: 1, stdout: '' });
      }
    };
    let fakeHexoSpawn = sinon.fake.resolves();
    deployer.__set__('spawn', fakeHexoSpawn);

    beforeEach(() => {
      hexo = {
        public_dir: publicDir,
        log: {
          info: sinon.stub(),
          fatal: sinon.stub()
        }
      };
      args = { ...argsDefault };

      fakeHexoSpawn = sinon.fake.resolves();
      deployer.__set__('spawn', fakeHexoSpawn);
    });

    afterEach(() => {
      sinon.restore();
    });

    it('should display help message if required args are missing', () => {
      args = {};
      const consoleStub = sinon.stub(console, 'log');

      const result = deployer.call(hexo, args);

      expect(result).to.be.undefined;
      expect(consoleStub.callCount).to.be.equal(1);
      expect(consoleStub.args[0][0]).to.contain(
        'You should configure deployment settings in _config.yml first!'
      );

      expect(fakeHexoSpawn.callCount).to.be.equal(0);

      consoleStub.restore();
    });

    it('should set default values for optional args', () => {
      args = { ...args };

      return deployer.call(hexo, args).then(() => {
        expect(args.delete).to.be.true;
        expect(args.verbose).to.be.true;
        expect(args.progress).to.be.true;
        expect(args.ignore_errors).to.be.false;
        expect(args.create_before_update).to.be.false;

        const spawnArgs = fakeHexoSpawn.args[0][1];
        expect(fakeHexoSpawn.callCount).to.be.equal(1);
        expect(fakeHexoSpawn.args[0][0]).to.equal('rsync');
        expect(fakeHexoSpawn.args[0][2]).to.eql({ verbose: true });

        expect(spawnArgs).to.include('--delete');
        expect(spawnArgs).to.include('-v');
        expect(spawnArgs).to.include('-az');
        expect(spawnArgs).to.include(
          process.platform === 'win32'
            ? pathFn.basename(hexo.public_dir) + '/'
            : hexo.public_dir
        );
        expect(spawnArgs).to.include(`${args.user}@${args.host}:${args.root}`);
      });
    });

    it('should add port to params if provided', () => {
      args = { ...args, port: 11451 };

      return deployer.call(hexo, args).finally(() => {
        const spawnArgs = fakeHexoSpawn.args[0][1];

        expect(fakeHexoSpawn.callCount).to.be.equal(1);
        expect(spawnArgs).to.include(`ssh -p ${args.port}`);
      });
    });

    it('should handle invalid port number', () => {
      args = { ...args, port: 99999 };

      return deployer.call(hexo, args).finally(() => {
        const spawnArgs = fakeHexoSpawn.args[0][1];

        expect(fakeHexoSpawn.callCount).to.be.equal(1);
        expect(spawnArgs.join()).to.not.include(' -p ');
      });
    });

    it('should add port and key to params if provided', () => {
      args = { ...args, port: 2222, key: _testDir + 'key' };

      return deployer.call(hexo, args).finally(() => {
        const spawnArgs = fakeHexoSpawn.args[0][1];

        expect(fakeHexoSpawn.callCount).to.be.equal(1);
        expect(spawnArgs).to.include(`ssh -i ${args.key} -p ${args.port}`);
      });
    });

    it('should add port and rsh to params if provided', () => {
      args = { ...args, port: 2222, rsh: 'mosh' };

      return deployer.call(hexo, args).finally(() => {
        const spawnArgs = fakeHexoSpawn.args[0][1];

        expect(fakeHexoSpawn.callCount).to.be.equal(1);
        expect(spawnArgs).to.include(`'${args.rsh}' -p ${args.port}`);
      });
    });
    it('should add port and rsh and key to params if provided', () => {
      args = { ...args, port: 2222, rsh: 'mosh', key: _testDir + 'key' };

      return deployer.call(hexo, args).finally(() => {
        const spawnArgs = fakeHexoSpawn.args[0][1];

        expect(fakeHexoSpawn.callCount).to.be.equal(1);
        expect(spawnArgs).to.include(
          `'${args.rsh}' -i ${args.key} -p ${args.port}`
        );
      });
    });

    it('should handle create_before_update correctly', async () => {
      args = { ...args, create_before_update: true };

      return deployer.call(hexo, args).finally(() => {
        const spawnArgs1 = fakeHexoSpawn.getCall(0).args[1];
        const spawnArgs2 = fakeHexoSpawn.getCall(1).args[1];

        expect(fakeHexoSpawn.callCount).to.equal(2);
        expect(spawnArgs1).to.include('--ignore-existing');
        expect(spawnArgs2).to.not.include('--ignore-existing');
      });
    });

    it('check sinon work properly', () => {
      expect(fakeHexoSpawn.callCount).to.be.equal(0);
    });

    it('should pass SSH_ASKPASS env to spawn when passphrase is provided', () => {
      args = { ...args, passphrase: 'secret' };

      return deployer.call(hexo, args).finally(() => {
        const spawnOptions = fakeHexoSpawn.args[0][2];

        expect(fakeHexoSpawn.callCount).to.be.equal(1);
        expect(spawnOptions.env.SSH_ASKPASS_REQUIRE).to.equal('force');
        expect(spawnOptions.env.SSH_ASKPASS).to.be.a('string').and.not.empty;
        expect(spawnOptions.env.DISPLAY).to.exist;
        expect(spawnOptions.env.HEXO_RSYNC_PASSPHRASE).to.equal('secret');
        expect(fakeHexoSpawn.args[0][1]).to.not.include('secret');
      });
    });

    [
      { name: 'with a port', options: { port: 2222 }, rsh: `ssh -p 2222 ${publicKeyOnly}` },
      { name: 'with a port and a key', options: { port: 2222, key: 'tmp/key' }, rsh: `ssh -i tmp/key -p 2222 ${publicKeyOnly}` },
      { name: 'with a port and rsh', options: { port: 2222, rsh: 'mosh' }, rsh: `'mosh' -p 2222 ${publicKeyOnly}` },
      { name: 'with a port, rsh and a key', options: { port: 2222, rsh: 'mosh', key: 'tmp/key' }, rsh: `'mosh' -i tmp/key -p 2222 ${publicKeyOnly}` },
      { name: 'with an invalid port', options: { port: 99999 }, rsh: `ssh ${publicKeyOnly}` },
      { name: 'without a port', options: {}, rsh: `ssh ${publicKeyOnly}` }
    ].forEach(testCase => {
      it(`should restrict ssh to publickey authentication when a passphrase is provided (${testCase.name})`, () => {
        const fakeSpawn = sinon.fake.resolves();
        const deploy = deployer.__with__({ spawn: fakeSpawn });

        args = { ...args, passphrase: 'secret', ...testCase.options };

        return deploy(() => deployer.call(hexo, args)).then(() => {
          expect(fakeSpawn.args[0][1]).to.include('-e');
          expect(fakeSpawn.args[0][1]).to.include(testCase.rsh);
        });
      });
    });

    it('should not restrict ssh to publickey authentication when no passphrase is provided', () => {
      args = { ...args, port: 2222 };

      return deployer.call(hexo, args).then(() => {
        const spawnArgs = fakeHexoSpawn.args[0][1];

        expect(spawnArgs).to.include('ssh -p 2222');
        expect(spawnArgs).to.not.include('PreferredAuthentications');
      });
    });

    it('should restrict ssh to publickey authentication for both passes of create_before_update', () => {
      args = { ...args, port: 2222, passphrase: 'secret', create_before_update: true };

      return deployer.call(hexo, args).then(() => {
        expect(fakeHexoSpawn.callCount).to.equal(2);

        fakeHexoSpawn.args.forEach(([, spawnArgs]) => {
          expect(spawnArgs).to.include(`ssh -p 2222 ${publicKeyOnly}`);
        });
      });
    });

    it('should accept a numeric passphrase', () => {
      args = { ...args, passphrase: 123456 };

      return deployer.call(hexo, args).finally(() => {
        expect(fakeHexoSpawn.args[0][2].env.HEXO_RSYNC_PASSPHRASE).to.equal('123456');
      });
    });

    it('should reject a passphrase that is neither a string nor a number', () => {
      args = { ...args, passphrase: true };

      expect(() => deployer.call(hexo, args)).to.throw(/deploy\.passphrase must be a string/);
      expect(fakeHexoSpawn.callCount).to.equal(0);
    });

    [true, false].forEach(posix => {
      const format = posix ? 'POSIX' : 'batch';

      it(`should not write the passphrase into the ${format} askpass script`, () => {
        const passphrase = 'pa$$w0rd&|<>^%\'quote';
        let scriptContent, spawnOptions;

        fakeHexoSpawn = sinon.fake((command, params, options) => {
          scriptContent = readFileSync(options.env.SSH_ASKPASS, 'utf8');
          spawnOptions = options;
          return Promise.resolve();
        });

        args = { ...args, passphrase };

        return deployer.__with__({
          isPosixRsync: () => posix,
          spawn: fakeHexoSpawn
        })(() => deployer.call(hexo, args).then(() => {
          expect(scriptContent).to.include('HEXO_RSYNC_PASSPHRASE');
          expect(scriptContent).to.not.include(passphrase);
          expect(spawnOptions.env.HEXO_RSYNC_PASSPHRASE).to.equal(passphrase);
        }));
      });
    });

    itPosix('askpass script should answer only the private key unlock prompt', () => {
      const passphrase = 'pa$$w0rd&|<>^%\'quote';
      let answers;

      fakeHexoSpawn = sinon.fake((command, params, options) => {
        // Like ssh does, the prompt is passed as the only argument.
        const run = prompt => {
          const result = spawnSync(options.env.SSH_ASKPASS, [prompt], { encoding: 'utf8', env: options.env });

          return { status: result.status, stdout: result.stdout.trim() };
        };

        answers = { unlock: run(unlockPrompt) };
        for (const [name, prompt] of Object.entries(declinedPrompts)) answers[name] = run(prompt);
        return Promise.resolve();
      });
      deployer.__set__('spawn', fakeHexoSpawn);

      args = { ...args, passphrase };

      return deployer.call(hexo, args).then(() => {
        expect(answers.unlock).to.deep.equal({ status: 0, stdout: passphrase });
        expectDeclined(answers);
      });
    });

    itWindows('batch askpass script should answer only the private key unlock prompt', () => {
      const passphrase = 'pa$$w0rd&|<>^%\'quote';
      let answers;

      fakeHexoSpawn = sinon.fake((command, params, options) => {
        // Like Windows OpenSSH does, the prompt is passed quoted.
        const run = prompt => {
          const result = spawnSync(`"${options.env.SSH_ASKPASS}" "${prompt}"`, { encoding: 'utf8', env: options.env, shell: true });

          return { status: result.status, stdout: result.stdout.trim() };
        };

        answers = { unlock: run(unlockPrompt) };
        for (const [name, prompt] of Object.entries(declinedPrompts)) answers[name] = run(prompt);
        return Promise.resolve();
      });

      args = { ...args, passphrase };

      return deployer.__with__({ isPosixRsync: () => false, spawn: fakeHexoSpawn })(() => deployer.call(hexo, args))
        .then(() => {
          expect(answers.unlock).to.deep.equal({ status: 0, stdout: passphrase });
          expectDeclined(answers);
        });
    });

    it('should create and clean up askpass script', () => {
      let scriptPath, existedDuringDeploy;

      fakeHexoSpawn = sinon.fake((command, params, options) => {
        if (!scriptPath) scriptPath = options.env.SSH_ASKPASS;
        existedDuringDeploy = existsSync(scriptPath);
        return Promise.resolve();
      });
      deployer.__set__('spawn', fakeHexoSpawn);

      args = { ...args, passphrase: 'secret' };

      return deployer.call(hexo, args).finally(() => {
        expect(existedDuringDeploy).to.be.true;
        expect(existsSync(scriptPath)).to.be.false;
      });
    });

    it('should use a unique askpass script for every deployment', () => {
      const scriptPaths = [];

      fakeHexoSpawn = sinon.fake((command, params, options) => {
        scriptPaths.push(options.env.SSH_ASKPASS);
        return Promise.resolve();
      });
      deployer.__set__('spawn', fakeHexoSpawn);

      args = { ...args, passphrase: 'secret' };

      return deployer
        .call(hexo, args)
        .then(() => deployer.call(hexo, args))
        .then(() => {
          expect(scriptPaths.length).to.equal(2);
          expect(scriptPaths[0]).to.not.equal(scriptPaths[1]);
        });
    });

    it('should not fail when the askpass script was removed already', () => {
      fakeHexoSpawn = sinon.fake((command, params, options) => {
        unlinkSync(options.env.SSH_ASKPASS);
        return Promise.resolve();
      });
      deployer.__set__('spawn', fakeHexoSpawn);

      args = { ...args, passphrase: 'secret' };

      return deployer.call(hexo, args);
    });

    it('should not create an askpass script when assembling the rsync arguments fails', () => {
      const createAskpassScript = deployer.__get__('createAskpassScript');
      let scriptCreated;

      args = { ...args, passphrase: 'secret', args: ['--exclude=foo'] };

      return deployer.__with__({
        createAskpassScript: posix => {
          scriptCreated = true;
          return createAskpassScript(posix);
        }
      })(() => {
        expect(() => deployer.call(hexo, args)).to.throw(TypeError);
        expect(scriptCreated).to.be.undefined;
        expect(fakeHexoSpawn.callCount).to.equal(0);
      });
    });

    it('should not set env when passphrase is missing', () => {
      return deployer.call(hexo, args).finally(() => {
        expect(fakeHexoSpawn.args[0][2]).to.not.have.property('env');
      });
    });

    describe('askpass script format', () => {
      // Stands in for `where.exe rsync`, which lists one path per line.
      const where = (...paths) => sinon.fake.returns(paths.join('\r\n') + '\r\n');
      // Stands in for the lookup of the runtime DLL next to rsync.
      const dlls = names => sinon.fake(file => names.includes(file.split(/[\\/]/).pop()));
      const detect = (execFileSync, existsSync, platform = 'win32') => {
        let posix;

        deployer.__with__({ process: { platform }, execFileSync, fs: { existsSync } })(() => {
          posix = deployer.__get__('isPosixRsync')();
        });

        return posix;
      };

      it('should detect a Cygwin rsync', () => {
        expect(detect(where('C:\\cygwin64\\bin\\rsync.exe'), dlls(['cygwin1.dll']))).to.be.true;
      });

      it('should detect an MSYS2 rsync', () => {
        expect(detect(where('C:\\msys64\\usr\\bin\\rsync.exe'), dlls(['msys-2.0.dll']))).to.be.true;
      });

      it('should detect a native Windows rsync', () => {
        expect(detect(where('C:\\Program Files\\rsync\\rsync.exe'), dlls([]))).to.be.false;
      });

      it('should look next to the rsync that comes first on PATH', () => {
        const existsSync = dlls([]);

        expect(detect(where('C:\\Program Files\\rsync\\rsync.exe', 'C:\\cygwin64\\bin\\rsync.exe'), existsSync)).to.be.false;
        expect(existsSync.args.map(([file]) => file.split(/[\\/]/).pop())).to.deep.equal(['cygwin1.dll', 'msys-2.0.dll']);
      });

      it('should use the batch script when rsync is not found', () => {
        expect(detect(sinon.fake.throws(new Error('not found')), dlls(['cygwin1.dll']))).to.be.false;
      });

      it('should use the POSIX script everywhere else', () => {
        expect(detect(sinon.fake(), dlls([]), 'linux')).to.be.true;
      });
    });
  });

  // Runs the deployer through the real rsync and ssh against a real sshd that
  // offers password and keyboard-interactive authentication. Linux only: sshd
  // can be started there by an unprivileged user, with its PAM support enabled.
  describe('passphrase against a server that offers other authentication methods', function() {
    const itLinux = process.platform === 'linux' && existsSync('/usr/sbin/sshd') ? it : it.skip;
    const deployer = require('../lib/deployer');
    const passphrase = 'secret';
    // A user that exists everywhere, and that never authenticates successfully.
    const user = 'nobody';

    this.timeout(30000);

    let sshd, sshdLog, dir, port, knownHosts, clientKey;

    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

    // The authentication methods the server has seen the client ask for.
    const authMethods = log => Array.from(log.matchAll(/userauth-request for user \S+ service \S+ method (\S+)/g), match => match[1])
      .filter(method => method !== 'none');

    // sshd logs to a pipe, so the lines of a finished connection need a moment to arrive.
    const settle = async () => {
      let last = -1;

      while (last !== sshdLog.length) {
        last = sshdLog.length;
        await delay(200);
      }
    };

    const run = (command, commandArgs, options) => {
      const result = spawnSync(command, commandArgs, { encoding: 'utf8', ...options });

      if (result.error) throw result.error;
      return result;
    };

    before(function() {
      if (process.platform !== 'linux' || !existsSync('/usr/sbin/sshd')) this.skip();
    });

    before(async () => {
      dir = pathFn.resolve(_testDir, 'sshd');
      const hostKey = pathFn.resolve(dir, 'host_key');
      const config = pathFn.resolve(dir, 'sshd_config');

      clientKey = pathFn.resolve(dir, 'client_key');
      knownHosts = pathFn.resolve(dir, 'known_hosts');
      port = await new Promise((resolve, reject) => {
        const server = net.createServer();

        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const { port: freePort } = server.address();

          server.close(() => resolve(freePort));
        });
      });

      await mkdir(dir, { recursive: true });

      const keygen = args => {
        const result = run('ssh-keygen', ['-q', ...args]);

        if (result.status !== 0) throw new Error(result.stderr);
      };

      keygen(['-t', 'ed25519', '-N', '', '-f', hostKey]);
      // Encrypted, and unknown to the server: the client can only unlock the key
      // and fail, as it does against a server it has no access to.
      keygen(['-t', 'ed25519', '-N', passphrase, '-f', clientKey]);

      const hostKeyLine = readFileSync(`${hostKey}.pub`, 'utf8').trim();

      await writeFile(knownHosts, `[127.0.0.1]:${port} ${hostKeyLine}\n`);
      await writeFile(config, [
        'ListenAddress 127.0.0.1',
        `Port ${port}`,
        `HostKey ${hostKey}`,
        'AuthorizedKeysFile /nonexistent',
        'PasswordAuthentication yes',
        'KbdInteractiveAuthentication yes',
        'UsePAM yes',
        'LogLevel DEBUG'
      ].join('\n') + '\n');

      sshdLog = '';
      sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', config]);
      sshd.stderr.on('data', chunk => {
        sshdLog += chunk;
      });

      for (let i = 0; !sshdLog.includes('Server listening on'); i++) {
        if (sshd.exitCode !== null || i === 50) throw new Error(`sshd could not start:\n${sshdLog}`);
        await delay(100);
      }
    });

    after(async () => {
      if (sshd) sshd.kill();
      if (dir) await rm(dir, { recursive: true, force: true });
    });

    itLinux('should not fall back to password or keyboard-interactive authentication', async () => {
      const askpassEnv = {
        SSH_ASKPASS_REQUIRE: 'force',
        DISPLAY: 'dummy:0',
        HEXO_RSYNC_PASSPHRASE: passphrase
      };
      // The options keep the user's own ssh configuration and keys out of the run.
      const sshOptions = ['-F', 'none', '-o', 'IdentitiesOnly=yes', '-o', `UserKnownHostsFile=${knownHosts}`];

      // Control: a helper that answers every prompt, as the first version of the
      // passphrase support did. The key is not authorized, so ssh falls back to
      // the other methods and hands them the passphrase. One attempt per method
      // is enough to see them; their failures are slow.
      const askpass = pathFn.resolve(dir, 'askpass');

      await writeFile(askpass, '#!/bin/sh\nprintf \'%s\\n\' "$HEXO_RSYNC_PASSPHRASE"\n', { mode: 0o700 });
      run('ssh', [...sshOptions, '-i', clientKey, '-o', 'NumberOfPasswordPrompts=1', '-p', String(port), `${user}@127.0.0.1`, 'true'], {
        env: { ...process.env, SSH_ASKPASS: askpass, ...askpassEnv }
      });
      await settle();

      const control = authMethods(sshdLog);

      expect(control).to.include('publickey');
      expect(control, 'the test server must accept password and keyboard-interactive attempts').to.include.members(['password', 'keyboard-interactive']);

      // The deployer, against the same server with the same key. `-i` takes the
      // key unquoted, so the options above ride along with it.
      sshdLog = '';
      const error = await deployer.call({ public_dir: pathFn.resolve(_testDir, 'public') }, {
        host: '127.0.0.1',
        user,
        root: '/nonexistent',
        port,
        key: [clientKey, ...sshOptions].join(' '),
        passphrase
      }).catch(e => e);

      await settle();

      // The deployment fails because the key is not authorized.
      expect(error).to.be.an('error');
      expect(authMethods(sshdLog)).to.deep.equal(['publickey']);
    });
  });
});
