# hexo-deployer-rsync

[![Build Status](https://github.com/hexojs/hexo-deployer-rsync/workflows/Tester/badge.svg)](https://github.com/hexojs/hexo-deployer-rsync/actions?query=workflow%3ATester)
[![NPM version](https://badge.fury.io/js/hexo-deployer-rsync.svg)](https://www.npmjs.com/package/hexo-deployer-rsync)
[![Coverage Status](https://coveralls.io/repos/github/hexojs/hexo-deployer-rsync/badge.svg)](https://coveralls.io/github/hexojs/hexo-deployer-rsync)

Rsync deployer plugin for [Hexo].

## Installation

``` bash
$ npm install hexo-deployer-rsync --save
```

## Options

You can configure this plugin in `_config.yml`.

``` yaml
deploy:
  type: rsync
  host: <host>
  user: <user>
  root: <root>
  port: [port] # Default is 22
  delete: [true|false] # Default is true
  progress: [true|false] # Default is true
  args: <rsync args>
  rsh: <remote shell>
  key: <key>
  passphrase: <passphrase> # Passphrase of the SSH private key
  verbose: [true|false] # Default is true
  ignore_errors: [true|false] # Default is false
  create_before_update: [true|false] # Default is false
```

- **host**: Address of remote host
- **user**: Username
- **root**: Root directory of remote host
- **port**: Port
- **delete**: Delete old files on remote host
- **progress**: Show rsync progress
- **args**: Rsync arguments (support space-separated strings)
- **rsh**: Specify the remote shell to use
- **key**: Custom SSH private key
- **passphrase**: Passphrase of the SSH private key. It is passed to ssh via the `SSH_ASKPASS` mechanism: a temporary script is created before deployment and removed afterwards. The passphrase itself is handed to the rsync process through its environment and is never written to disk. While the passphrase is set, ssh is restricted to public key authentication and the script only answers the private key unlock prompt, so ssh can never hand it a password or keyboard-interactive prompt. The script declines an unknown host key too, so a host whose key is not in `known_hosts` still fails with `Host key verification failed`. The script format is detected automatically from the rsync build that the plugin resolves via `PATH` - a POSIX shell script with mode `0700` for Unix and Cygwin/MSYS2 environments, a batch script for native Windows OpenSSH. The ssh client is not inspected, so on Windows rsync and ssh must come from the same runtime layer (for example Cygwin rsync with Cygwin ssh); otherwise the passphrase is never delivered. Requires OpenSSH >= 8.4 (`SSH_ASKPASS_REQUIRE=force` support).
- **verbose**: Display verbose messages
- **ignore_errors**: Ignore errors
- **create_before_update**: First create non-existing files, then update existing files

## License

MIT

[Hexo]: https://hexo.io/
