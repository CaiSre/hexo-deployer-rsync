'use strict';

const { existsSync, readFileSync, unlinkSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { writeFile, mkdir, rm } = require('node:fs/promises');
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

    itPosix('askpass script should answer the passphrase prompt and decline a confirmation prompt', () => {
      const passphrase = 'pa$$w0rd&|<>^%\'quote';
      let answers;

      fakeHexoSpawn = sinon.fake((command, params, options) => {
        const run = prompt => {
          const result = spawnSync(options.env.SSH_ASKPASS, [prompt], { encoding: 'utf8', env: options.env });

          return { status: result.status, stdout: result.stdout };
        };

        answers = {
          passphrase: run('Enter passphrase for key \'/tmp/id_ed25519\': '),
          confirmation: run('Are you sure you want to continue connecting (yes/no)? ')
        };
        return Promise.resolve();
      });
      deployer.__set__('spawn', fakeHexoSpawn);

      args = { ...args, passphrase };

      return deployer.call(hexo, args).then(() => {
        expect(answers.passphrase).to.deep.equal({ status: 0, stdout: passphrase + '\n' });
        expect(answers.confirmation.status).to.not.equal(0);
        expect(answers.confirmation.stdout).to.equal('');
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
  });
});
