import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { explainFailure, runNpmScript } from '../src/run-check.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeProject, formatMarkdownReport, formatJsonReport } from '../src/analyze.js';

function makeProject({ packageJson, readme = '# Demo\n\nRun `npm test`.' , extraFiles = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloneproof-test-'));
  if (packageJson !== undefined) fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(packageJson, null, 2));
  if (readme !== null) fs.writeFileSync(path.join(root, 'README.md'), readme);
  for (const [name, content] of Object.entries(extraFiles)) fs.writeFileSync(path.join(root, name), content);
  return root;
}

test('passes basic checks for a well-documented project', () => {
  const root = makeProject({
    packageJson: { name: 'demo', engines: { node: '>=22' }, scripts: { test: 'node --test', dev: 'node app.js' } },
    extraFiles: { 'package-lock.json': '{"name":"demo","lockfileVersion":3,"packages":{}}' }
  });
  const result = analyzeProject(root);
  assert.equal(result.summary.fail, 0);
  assert.ok(result.checks.some((item) => item.title === 'README npm commands match package.json' && item.status === 'PASS'));
  fs.rmSync(root, { recursive: true, force: true });
});
test('passes when installed Node.js version satisfies the required range', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=22' },
      scripts: { test: 'node --test' }
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'PASS');
  assert.match(compatibilityCheck.detail, /satisfies the required range/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('fails when installed Node.js version does not satisfy the required range', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=22' },
      scripts: { test: 'node --test' }
    }
  });

  const result = analyzeProject(root, 'v20.0.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'FAIL');
  assert.match(compatibilityCheck.detail, /does not satisfy the required range/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when the declared Node.js version range is invalid', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=not-a-version' },
      scripts: { test: 'node --test' }
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'WARN');
  assert.match(compatibilityCheck.detail, /range.*invalid/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when the installed Node.js version cannot be interpreted', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=22' },
      scripts: { test: 'node --test' }
    }
  });

  const result = analyzeProject(root, 'not-a-version');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'WARN');
  assert.match(compatibilityCheck.detail, /could not be interpreted/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('checks compatibility using the .nvmrc file when engines.node is absent', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '24.22.0'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'PASS');
  assert.match(compatibilityCheck.detail, /24\.22\.0/);

  fs.rmSync(root, { recursive: true, force: true });
});
test('prioritizes package.json engines.node over other version files', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: {
        node: '>=20 <21'
      },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '24.22.0',
      '.node-version': '24.22.0'
    }
  });

  const result = analyzeProject(root, 'v20.19.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'PASS');
  assert.match(compatibilityCheck.detail, /package\.json engines\.node/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when a lower-priority Node.js version declaration is invalid', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: {
        node: '>=20 <21'
      },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': 'not-a-version'
    }
  });

  const result = analyzeProject(root, 'v20.19.0');

  const consistencyCheck = result.checks.find(
    (item) => item.title === 'Node.js version declarations are compatible'
  );

  assert.ok(consistencyCheck);
  assert.equal(consistencyCheck.status, 'WARN');
  assert.match(consistencyCheck.detail, /\.nvmrc/i);
  assert.match(consistencyCheck.detail, /invalid/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when Node.js version declarations conflict', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: {
        node: '20.19.0'
      },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '24.22.0',
      '.node-version': '24.22.0'
    }
  });

  const result = analyzeProject(root, 'v20.19.0');

  const consistencyCheck = result.checks.find(
    (item) => item.title === 'Exact Node.js version declarations are consistent'
  );

  assert.ok(consistencyCheck);
  assert.equal(consistencyCheck.status, 'WARN');
  assert.match(consistencyCheck.detail, /20\.19\.0/);
  assert.match(consistencyCheck.detail, /24\.22\.0/);

  fs.rmSync(root, { recursive: true, force: true });
});
test('does not flag equivalent exact Node.js versions as conflicting', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: 'v24.22.0' },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '24.22.0'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const consistencyCheck = result.checks.find(
    (item) => item.title === 'Exact Node.js version declarations are consistent'
  );

  assert.ok(consistencyCheck);
  assert.equal(consistencyCheck.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});

test('does not flag different Node.js version ranges as exact conflicts', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=20 <22' },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': 'lts/*'
    }
  });

  const result = analyzeProject(root, 'v20.19.0');

  const consistencyCheck = result.checks.find(
    (item) => item.title === 'Exact Node.js version declarations are consistent'
  );

  assert.ok(consistencyCheck);
  assert.equal(consistencyCheck.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when an exact Node.js version conflicts with engines.node range', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=20 <22' },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '24.22.0'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const consistencyCheck = result.checks.find(
    (item) => item.title === 'Node.js version declarations are compatible'
  );

  assert.ok(consistencyCheck);
  assert.equal(consistencyCheck.status, 'WARN');
  assert.match(consistencyCheck.detail, /engines\.node/i);
  assert.match(consistencyCheck.detail, /\.nvmrc/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('does not warn when an exact Node.js version satisfies engines.node range', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=20 <22' },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '20.19.0'
    }
  });

  const result = analyzeProject(root, 'v20.19.0');

  const consistencyCheck = result.checks.find(
    (item) => item.title === 'Node.js version declarations are compatible'
  );

  assert.ok(consistencyCheck);
  assert.equal(consistencyCheck.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});

test('warns when Node.js version ranges do not overlap', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=20 <22' },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '>=22 <24'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version declarations are compatible'
  );

  assert.ok(compatibilityCheck);
  assert.equal(compatibilityCheck.status, 'WARN');
  assert.match(compatibilityCheck.detail, /engines\.node/i);
  assert.match(compatibilityCheck.detail, /\.nvmrc/i);

  fs.rmSync(root, { recursive: true, force: true });
});

test('does not warn when Node.js version ranges overlap', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      engines: { node: '>=20 <23' },
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '>=22 <24'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version declarations are compatible'
  );

  assert.ok(compatibilityCheck);
  assert.equal(compatibilityCheck.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});

test('does not flag an nvm alias as an exact version conflict', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': 'lts/*',
      '.node-version': '24.22.0'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const consistencyCheck = result.checks.find(
    (item) => item.title === 'Exact Node.js version declarations are consistent'
  );

  assert.ok(consistencyCheck);
  assert.equal(consistencyCheck.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});

test('prioritizes .nvmrc over .node-version when engines.node is absent', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': '24.22.0',
      '.node-version': '20.0.0'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'PASS');
  assert.match(compatibilityCheck.detail, /\.nvmrc/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('recognizes lts aliases in .nvmrc without claiming compatibility', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': 'lts/*'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'WARN');
  assert.match(compatibilityCheck.detail, /alias/i);
  assert.match(compatibilityCheck.detail, /cannot be verified/i);

  fs.rmSync(root, { recursive: true, force: true });
});

test('recognizes the node alias in .nvmrc without claiming compatibility', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': 'node'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'WARN');
  assert.match(compatibilityCheck.detail, /alias/i);
  assert.match(compatibilityCheck.detail, /cannot be verified/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when engines.node is not a string', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' },
      engines: {
        node: 24
      }
    }
  });

  const result = analyzeProject(root);

  assert.ok(
    result.checks.some(
      (item) =>
        item.status === 'WARN' &&
        item.title === 'package.json Node.js version metadata'
    ),
    'Expected a warning for a non-string engines.node value'
  );

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects an incompatible version in .node-version when engines.node is absent', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.node-version': '20.0.0'
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const compatibilityCheck = result.checks.find(
    (item) => item.title === 'Node.js version compatibility'
  );

  assert.equal(compatibilityCheck.status, 'FAIL');
  assert.match(compatibilityCheck.detail, /does not satisfy/i);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when the .nvmrc file is empty', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.nvmrc': ''
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const documentationCheck = result.checks.find(
    (item) => item.title === 'Node.js version is documented'
  );

  assert.equal(documentationCheck.status, 'WARN');

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when the .node-version file is empty', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    },
    extraFiles: {
      '.node-version': ''
    }
  });

  const result = analyzeProject(root, 'v24.22.0');

  const documentationCheck = result.checks.find(
    (item) => item.title === 'Node.js version is documented'
  );

  assert.equal(documentationCheck.status, 'WARN');

  fs.rmSync(root, { recursive: true, force: true });
});

test('flags a README command whose script does not exist', () => {
  const root = makeProject({ packageJson: { name: 'demo', scripts: { test: 'node --test' } }, readme: '# Demo\n\nRun `npm run launch`.' });
  const result = analyzeProject(root);
  assert.ok(result.checks.some((item) => item.status === 'FAIL' && item.title === 'README npm commands match package.json'));
  fs.rmSync(root, { recursive: true, force: true });
});
test('reports missing README scripts without changing command syntax', () => {
  const root = makeProject({
    packageJson: { name: 'demo', scripts: { test: 'node --test' } },
    readme: '# Demo\n\nStart with `npm start`.'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'README npm commands match package.json'
  );

  assert.equal(check.status, 'FAIL');
  assert.match(check.detail, /start/);
assert.doesNotMatch(check.detail, /npm run start/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('warns when README has no recognized npm script commands', () => {
  const root = makeProject({
    packageJson: { name: 'demo', scripts: { test: 'node --test' } },
    readme: '# Demo'
  });

  try {
    const result = analyzeProject(root);
    const check = result.checks.find(
      (item) => item.title === 'README contains runnable npm commands'
    );

    assert.ok(check, 'Expected a README command warning');
    assert.equal(check.status, 'WARN');
    assert.match(check.detail, /No familiar npm run\/test\/start commands were detected/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('detects missing npm scripts inside fenced README code blocks', () => {
  const root = makeProject({
    packageJson: {
      name: 'fenced-readme-demo',
      scripts: {
        test: 'node --test'
      }
    },
    readme:
      '# Fenced README Demo\n\n' +
      'Start the development server:\n\n' +
      '```powershell\n' +
      'npm run dev\n' +
      '```\n'
  });

  try {
    const result = analyzeProject(root);

    const finding = result.checks.find(
      item => item.title === 'README npm commands match package.json'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'FAIL');
    assert.match(finding.detail, /dev/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('detects missing scripts in PowerShell multiline README commands', () => {
  const root = makeProject({
    packageJson: {
      name: 'multiline-readme-demo',
      scripts: {
        test: 'node --test'
      }
    },
    readme:
      '# Multiline README Demo\n\n' +
      'Start the development server:\n\n' +
      '```powershell\n' +
      'npm run `\n' +
      '  dev\n' +
      '```\n'
  });

  try {
    const result = analyzeProject(root);

    const finding = result.checks.find(
      item => item.title === 'README npm commands match package.json'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'FAIL');
    assert.match(finding.detail, /dev/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('warns about common Unix-only script syntax', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { clean: 'rm -rf dist' }
    },
    readme: '# Demo'
  });

  const result = analyzeProject(root);

  const windowsWarning = result.checks.find(
    (item) => item.status === 'WARN' &&
      item.title.includes('Windows shell')
  );

  assert.ok(windowsWarning, 'Expected a Windows shell compatibility warning');
  assert.ok(
    windowsWarning.detail.includes('Suggested fix:'),
    'Expected the warning to include a suggested fix'
  );
  assert.ok(
    windowsWarning.detail.includes('Remove-Item'),
    'Expected a PowerShell alternative for rm -rf'
  );

  fs.rmSync(root, { recursive: true, force: true });
});

test('does not warn for a basic cross-platform Node.js command', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        start: 'node app.js'
      }
    },
    readme: '# Demo'
  });

  const result = analyzeProject(root);

  const windowsCheck = result.checks.find(
    (item) => item.title.includes('Windows shell')
  );

  assert.ok(windowsCheck);
  assert.equal(windowsCheck.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});

test('warns when a Node.js script references a missing local file', () => {
  const root = makeProject({
    packageJson: {
      name: 'broken-demo',
      scripts: {
        test: 'node missing-file.js'
      }
    },
    readme: '# Broken Demo'
  });

  const result = analyzeProject(root);

  const missingFileCheck = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(
    missingFileCheck,
    'Expected a check for local script files'
  );
  assert.equal(missingFileCheck.status, 'WARN');
  assert.ok(missingFileCheck.detail.includes('missing-file.js'));

  fs.rmSync(root, { recursive: true, force: true });
});


test('passes when a Node.js script references an existing local file', () => {
  const root = makeProject({
    packageJson: {
      name: 'working-demo',
      scripts: {
        start: 'node server.js'
      }
    },
    readme: '# Working Demo',
    extraFiles: {
      'server.js': 'console.log("server started");'
    }
  });

  const result = analyzeProject(root);

  const localFileCheck = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(localFileCheck);
  assert.equal(localFileCheck.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when a Node.js script references a missing extensionless entry file', () => {
  const root = makeProject({
    packageJson: {
      name: 'broken-extensionless-demo',
      scripts: {
        start: 'node missing-entry-file'
      }
    },
    readme: '# Broken Extensionless Demo'
  });

  const result = analyzeProject(root);

  const localFileCheck = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(localFileCheck);
  assert.equal(localFileCheck.status, 'WARN');
  assert.match(localFileCheck.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when a node.exe script references a missing local file', () => {
  const root = makeProject({
    packageJson: {
      name: 'broken-node-exe-demo',
      scripts: {
        start: 'node.exe missing-entry-file'
      }
    },
    readme: '# Broken Node EXE Demo'
  });

  const result = analyzeProject(root);

  const localFileCheck = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(localFileCheck);
  assert.equal(localFileCheck.status, 'WARN');
  assert.match(localFileCheck.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when a path-qualified node.exe script references a missing local file', () => {
  const root = makeProject({
    packageJson: {
      name: 'broken-path-node-demo',
      scripts: {
        start: '.\\node.exe missing-entry-file'
      }
    },
    readme: '# Broken Path Node Demo'
  });

  const result = analyzeProject(root);

  const localFileCheck = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(localFileCheck);
  assert.equal(localFileCheck.status, 'WARN');
  assert.match(localFileCheck.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});
test('warns when a quoted node.exe path references a missing local file', () => {
  const root = makeProject({
    packageJson: {
      name: 'broken-quoted-node-demo',
      scripts: {
        start: '"C:\\Program Files\\nodejs\\node.exe" missing-entry-file'
      }
    },
    readme: '# Broken Quoted Node Demo'
  });

  const result = analyzeProject(root);

  const localFileCheck = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(localFileCheck);
  assert.equal(localFileCheck.status, 'WARN');
  assert.match(localFileCheck.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});
test('detects Unix delete command after || in a longer script', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        clean: 'echo Preparing && echo Cleaning || rm -rf dist'
      }
    },
    readme: '# Demo'
  });
  const result = analyzeProject(root);

  const windowsCheck = result.checks.find(
    (item) => item.title.includes('Windows shell')
  );

  assert.ok(windowsCheck);
  assert.equal(windowsCheck.status, 'WARN');
  assert.match(windowsCheck.detail, /rm -rf/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects Unix delete command after && with extra spaces', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        clean: 'echo Cleaning &&   rm -rf dist'
      }
    },
    readme: '# Demo'
  });

  const result = analyzeProject(root);

  const windowsCheck = result.checks.find(
    (item) => item.title.includes('Windows shell')
  );

  assert.ok(windowsCheck);
  assert.equal(windowsCheck.status, 'WARN');
  assert.match(windowsCheck.detail, /rm -rf/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects Unix delete command on a new line', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        clean: 'echo Cleaning\nrm -rf dist'
      }
    },
    readme: '# Demo'
  });

  const result = analyzeProject(root);

  const windowsCheck = result.checks.find(
    (item) => item.title.includes('Windows shell')
  );

  assert.ok(windowsCheck);
  assert.equal(windowsCheck.status, 'WARN');
  assert.match(windowsCheck.detail, /rm -rf/);

  fs.rmSync(root, { recursive: true, force: true });
});



test('detects Unix-only commands after ||', () => {

  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        clean: 'echo Cleaning || rm -rf dist'
      }
    },
    readme: '# Demo'
  });

  const result = analyzeProject(root);

  const windowsCheck = result.checks.find(
    (item) => item.title.includes('Windows shell')
  );

  assert.ok(windowsCheck);
  assert.equal(windowsCheck.status, 'WARN');
  assert.match(windowsCheck.detail, /rm -rf/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects Unix delete command after a semicolon', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        clean: 'echo Cleaning; rm -rf dist'
      }
    },
    readme: '# Demo'
  });

  const result = analyzeProject(root);

  const windowsCheck = result.checks.find(
    (item) => item.title.includes('Windows shell')
  );

  assert.ok(windowsCheck);
  assert.equal(windowsCheck.status, 'WARN');
  assert.match(windowsCheck.detail, /rm -rf/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('warns about Unix-style environment variable assignments', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        start: 'NODE_ENV=production node app.js'
      }
    },
    readme: '# Demo'
  });


  const result = analyzeProject(root);
  const windowsCheck = result.checks.find(
    (item) => item.title.includes('Windows shell')
  );

  assert.ok(windowsCheck);
  assert.equal(windowsCheck.status, 'WARN');
  assert.match(windowsCheck.detail, /environment variable/i);

  fs.rmSync(root, { recursive: true, force: true });
});

test('writes a useful Markdown report', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: { test: 'node --test' }
    }
  });

  const report = formatMarkdownReport(analyzeProject(root));

  assert.match(report, /CloneProof Setup Verification Report/);
  assert.match(report, /static checks only/i);
  assert.match(report, /Recommended Next Steps/);
  assert.match(report, /PASS/);
  assert.match(report, /WARN/);
  assert.match(report, /FAIL/);

  fs.rmSync(root, { recursive: true, force: true });
});



test('warns when a declared dependency is missing', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      dependencies: {
        'cloneproof-test-package': '1.0.0'
      }
    }
  });

  const result = analyzeProject(root);

  assert.ok(
    result.checks.some(
      (item) =>
        item.status === 'WARN' &&
        item.title === 'Declared dependencies are installed' &&
        item.detail?.includes('cloneproof-test-package')
    )
  );
    fs.rmSync(root, { recursive: true, force: true });
});

  test('does not fail for npm start inside a generated Express application example', () => {
  const root = makeProject({
    packageJson: {
      name: 'express-library',
      scripts: {
        test: 'node --test'
      }
    },
    readme: `# Express Library

## Quick Start

Generate a separate application:

\`\`\`bash
express /tmp/foo && cd /tmp/foo
\`\`\`

Install dependencies:

\`\`\`bash
npm install
\`\`\`

Start the generated application:

\`\`\`bash
npm start
\`\`\`

## Development

Run library tests:

\`\`\`bash
npm test
\`\`\`
`
  });

  try {
    const result = analyzeProject(root);

    const documentationCheck = result.checks.find(
      (item) => item.title === 'README npm commands match package.json'
    );

    assert.notEqual(
      documentationCheck?.status,
      'FAIL',
      'Commands for a generated application should not fail the library check'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('detects missing repository scripts after a generated app example', () => {
  const root = makeProject({
    packageJson: {
      name: 'express-library',
      scripts: {
        test: 'node --test'
      }
    },
    readme: `# Express Library

## Quick Start

Generate an application:

\`\`\`bash
express /tmp/foo && cd /tmp/foo
npm start
\`\`\`

## Library Development

Run the library's deployment command:

\`\`\`bash
npm run deploy
\`\`\`
`
  });

  try {
    const result = analyzeProject(root);

    const documentationCheck = result.checks.find(
      (item) => item.title === 'README npm commands match package.json'
    );

    assert.equal(documentationCheck?.status, 'FAIL');
    assert.match(documentationCheck.detail, /deploy/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('flags malformed package.json', () => {
  const root = makeProject({
    extraFiles: { 'package.json': '{ invalid json' }
  });

  const result = analyzeProject(root);

  assert.ok(
    result.checks.some(
      (item) =>
        item.status === 'FAIL' &&
        item.title === 'package.json is valid JSON'
    )
  );

  fs.rmSync(root, { recursive: true, force: true });
});
test('explains missing JavaScript modules', async () => {
  const { explainFailure } = await import('../src/run-check.js');

  const explanation = explainFailure(
    '',
    "Error: Cannot find module './missing-file.js'",
    'npm run test exited with code 1.'
  );

  assert.match(explanation, /module could not be found/i);
  assert.match(explanation, /import path is correct/i);
  assert.doesNotMatch(explanation, /npm package could not be found/i);
});
test('explains missing npm packages', async () => {
  const { explainFailure } = await import('../src/run-check.js');

  const explanation = explainFailure(
    '',
    "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'express' imported from app.js",
    'npm run test exited with code 1.'
  );

  assert.match(explanation, /npm package could not be found/i);
  assert.match(explanation, /npm install/i);
});
test('explains missing npm packages in CommonJS projects', async () => {
  const { explainFailure } = await import('../src/run-check.js');

  const explanation = explainFailure(
    '',
    "Error: Cannot find module 'express'\nRequire stack:\n- app.js",
    'npm run test exited with code 1.'
  );

  assert.match(explanation, /npm package could not be found/i);
  assert.match(explanation, /npm install/i);
});
test('explains missing scoped npm packages', async () => {
  const { explainFailure } = await import('../src/run-check.js');

  const explanation = explainFailure(
    '',
    "Error: Cannot find module '@scope/package'\nRequire stack:\n- app.js",
    'npm run test exited with code 1.'
  );

  assert.match(explanation, /npm package could not be found/i);
  assert.match(explanation, /npm install/i);
});
test('explains when a command cannot be started', () => {
  const explanation = explainFailure(
    '',
    'Error: spawn npm ENOENT',
    'Could not start the script: spawn npm ENOENT'
  );

  assert.match(explanation, /command|executable|could not be started/i);
});
test('explains occupied port errors', () => {
  const eaddrinuseExplanation = explainFailure(
    '',
    'Error: listen EADDRINUSE: address already in use :::3000',
    ''
  );

  assert.match(eaddrinuseExplanation, /port may already be occupied/i);

  const addressInUseExplanation = explainFailure(
    '',
    'Error: address already in use',
    ''
  );

  assert.match(addressInUseExplanation, /port may already be occupied/i);
});
test('explains JavaScript module format errors', () => {
  const explanation = explainFailure(
    '',
    'SyntaxError: Cannot use import statement outside a module',
    ''
  );

  assert.match(explanation, /module format mismatch/i);
  assert.match(explanation, /package\.json/i);
});
test('reports a clear error for a missing project path', () => {
  const missingPath = path.join(
    os.tmpdir(),
    'cloneproof-definitely-missing-project'
  );

  const result = spawnSync(
    process.execPath,
    ['src/cli.js', missingPath],
    {
      encoding: 'utf8',
      cwd: process.cwd()
    }
  );

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Project path does not exist or is not a directory/i
  );
});

test('handles an invalid scripts structure without crashing', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: 'hello',
      dependencies: {}
    }
  });

  const result = analyzeProject(root);

  assert.ok(result);
  assert.ok(Array.isArray(result.checks));
  assert.ok(result.checks.length > 0);

  fs.rmSync(root, { recursive: true, force: true });
});

test('warns when package metadata fields have invalid structures', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: 'hello',
      dependencies: 'not-an-object',
      devDependencies: [],
      engines: 'invalid'
    }
  });

  const result = analyzeProject(root);

  assert.ok(result);

assert.ok(
  result.checks.some(
    (item) =>
      item.status === 'WARN' &&
      item.title.includes('package.json metadata')
  ),
  'Expected a warning about invalid package.json metadata'
);

  fs.rmSync(root, { recursive: true, force: true });
});



test('warns when package script values are not strings', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        test: 123,
        start: null
      }
    }
  });

  const result = analyzeProject(root);

  assert.ok(
    result.checks.some(
      (item) =>
        item.status === 'WARN' &&
        item.title === 'Package script values are valid' &&
        item.detail.includes('test, start')
    )
  );

  fs.rmSync(root, { recursive: true, force: true });
});


test('warns when dependency version values are not strings', () => {
  const projectPath = makeProject({
    packageJson: {
      name: 'test-project',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      },
      dependencies: {
        express: 123
      }
    }
  });

  const result = analyzeProject(projectPath);

  assert.ok(
    result.checks.some(
      (item) =>
        item.status === 'WARN' &&
        item.title === 'Dependency version values are valid' &&
        item.detail.includes('express')
    ),
    'Expected a warning for a non-string dependency version'
  );
});

test('warns when dependency version strings are empty', () => {
  const projectPath = makeProject({
    packageJson: {
      name: 'test-project',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      },
      dependencies: {
        express: ''
      }
    }
  });

  const result = analyzeProject(projectPath);

  assert.ok(
    result.checks.some(
      (item) =>
        item.status === 'WARN' &&
        item.title === 'Dependency version values are valid' &&
        item.detail.includes('express')
    ),
    'Expected a warning for an empty dependency version'
  );
});


test('does not execute project test scripts by default', () => {
  const projectPath = makeProject({
    packageJson: {
      name: 'safety-test-project',
      version: '1.0.0',
      scripts: {
        test: 'node -e "require(\'node:fs\').writeFileSync(\'execution-marker.txt\', \'ran\')"'
      }
    }
  });

  const reportPath = path.join(projectPath, 'cloneproof-report.md');
  const cliPath = path.resolve('src/cli.js');

  const result = spawnSync(
    process.execPath,
    [cliPath, projectPath, reportPath],
    {
      encoding: 'utf8',
      timeout: 10000
    }
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Static analysis only\. No project scripts were executed\./
  );
  assert.doesNotMatch(result.stdout, /--- Execution Check ---/);
  assert.equal(
    fs.existsSync(path.join(projectPath, 'execution-marker.txt')),
    false,
    'The project test script should not have run'
  );
});
test('reports when a test script exceeds its timeout', {
  skip: process.platform !== 'win32'
}, async () => {
  const projectPath = makeProject({
    packageJson: {
      name: 'timeout-test-project',
      version: '1.0.0',
      scripts: {
        test: 'node -e "setTimeout(() => {}, 5000)"'
      }
    }
  });
  const result = await runNpmScript(projectPath, 'test', 500);
  assert.equal(result.success, false);
  assert.match(result.message, /timed out/i);
  assert.match(result.explanation, /exceeded its time limit/i);
});
test('stops timed-out test processes and their children', {
  skip: process.platform !== 'win32'
}, async () => {
  const projectPath = makeProject({
    packageJson: {
      name: 'process-termination-test',
      version: '1.0.0',
      scripts: {
        test: `node -e "const fs = require('node:fs'); fs.writeFileSync('started.txt', 'yes'); setTimeout(() => fs.writeFileSync('survived.txt', 'yes'), 4000)"`
      }
    }
  });

  try {
    const result = await runNpmScript(projectPath, 'test', 3000);

    assert.equal(result.success, false);
    assert.match(result.message, /timed out/i);

    assert.equal(
      fs.existsSync(path.join(projectPath, 'started.txt')),
      true,
      'The test process should have started'
    );

    await new Promise((resolve) => setTimeout(resolve, 5000));

    assert.equal(
      fs.existsSync(path.join(projectPath, 'survived.txt')),
      false,
      'The timed-out process should not continue running'
    );
  } finally {
    fs.rmSync(projectPath, { recursive: true, force: true });
  }
});

test('limits captured output from test scripts', {
  skip: process.platform !== 'win32'
}, async () => {
  const projectPath = makeProject({
    packageJson: {
      name: 'output-limit-test-project',
      version: '1.0.0',
      scripts: {
        test: 'node -e "process.stdout.write(\'x\'.repeat(2000000))"'
      }
    }
  });

  const result = await runNpmScript(projectPath, 'test', 5000);

  assert.equal(result.success, false);
  assert.match(result.message, /output limit/i);
});

test('Windows compatibility benchmark: known command patterns', async (t) => {
  const cases = [
    {
      name: 'detects rm -rf',
      command: 'rm -rf dist',
      expected: 'WARN'
    },
    {
      name: 'detects rm -r',
      command: 'rm -r dist',
      expected: 'WARN'
    },
    {
      name: 'detects rm -fr',
      command: 'rm -fr dist',
      expected: 'WARN'
    },
    {
      name: 'detects rm -rf after &&',
      command: 'echo Cleaning && rm -rf dist',
      expected: 'WARN'
    },
    {
  name: 'detects rm -rf after single ampersand',
  command: 'echo Cleaning & rm -rf dist',
  expected: 'WARN'
},
{
  name: 'detects rm -rf after single ampersand with extra spaces',
  command: 'echo Cleaning &   rm -rf dist',
  expected: 'WARN'
},
    {
      name: 'detects rm -rf after ||',
      command: 'echo Cleaning || rm -rf dist',
      expected: 'WARN'
    },
    {
      name: 'detects rm -rf after semicolon',
      command: 'echo Cleaning; rm -rf dist',
      expected: 'WARN'
    },
    {
  name: 'detects rm -rf after a single pipe',
  command: 'echo cleanup | rm -rf build',
  expected: 'WARN'
},
{
  name: 'detects rm -rf after a single pipe with extra spaces',
  command: 'echo cleanup |   rm -rf build',
  expected: 'WARN'
},
{
  name: 'detects Unix delete command inside sh -c',
  command: 'sh -c "rm -rf build"',
  expected: 'WARN'
},
{
  name: 'detects Unix delete command inside single-quoted sh -c',
  command: "sh -c 'rm -rf build'",
  expected: 'WARN'
},
{
  name: 'allows Unix command text inside quoted echo within sh -c',
  command: `sh -c "echo 'example && rm -rf dist'"`,
  expected: 'PASS'
},
{
  name: 'detects Unix delete command inside nested sh -c',
  command: `sh -c "sh -c 'rm -rf build'"`,
  expected: 'WARN'
},
{
  name: 'detects Unix delete after escaped quotes inside sh -c',
  command: String.raw`sh -c "echo \"hello\" && rm -rf dist"`,
  expected: 'WARN'
},
{
  name: 'detects Unix delete command inside parentheses',
  command: '(rm -rf dist)',
  expected: 'WARN'
},
{
  name: 'detects cp inside parentheses',
  command: '(cp source.txt destination.txt)',
  expected: 'WARN'
},
{
  name: 'detects grep inside parentheses',
  command: '(grep error log.txt)',
  expected: 'WARN'
},
{
  name: 'detects mkdir -p inside parentheses',
  command: '(mkdir -p build)',
  expected: 'WARN'
},
{
  name: 'detects export syntax inside parentheses',
  command: '(export NODE_ENV=test)',
  expected: 'WARN'
},
{
  name: 'detects inline environment assignment inside parentheses',
  command: '(NODE_ENV=test node app.js)',
  expected: 'WARN'
},
    {
      name: 'detects cp',
      command: 'cp source.txt destination.txt',
      expected: 'WARN'
    },
    {
      name: 'detects mv',
      command: 'mv source.txt destination.txt',
      expected: 'WARN'
    },
    {
      name: 'detects grep',
      command: 'grep error log.txt',
      expected: 'WARN'
    },
    {
      name: 'detects export syntax',
      command: 'export NODE_ENV=production',
      expected: 'WARN'
    },
    {
      name: 'detects inline NODE_ENV assignment',
      command: 'NODE_ENV=production node app.js',
      expected: 'WARN'
    },
    {
  name: 'detects inline custom environment variable assignment',
  command: 'MY_CUSTOM_FLAG=true node app.js',
  expected: 'WARN'
},
{
  name: 'detects inline environment assignment before python',
  command: 'MY_FLAG=true python app.py',
  expected: 'WARN'
},
{
  name: 'detects inline environment assignment with quoted spaces',
  command: 'MY_FLAG="hello world" python app.py',
  expected: 'WARN'
},
    {
      name: 'detects cp after semicolon',
      command: 'echo Starting; cp source.txt destination.txt',
      expected: 'WARN'
    },
    {
      name: 'detects multiple Unix commands in a build script',
      command: 'rm -rf dist && mkdir -p dist && cp source.txt dist/',
      expected: 'WARN'
    },
    {
      name: 'detects Unix environment assignment in a startup script',
      command: 'export NODE_ENV=production && node server.js',
      expected: 'WARN'
    },
    {
      name: 'allows a combined cross-platform Node.js build script',
      command: 'echo Building && node scripts/build.js && echo Done',
      expected: 'PASS'
    },
    {
      name: 'detects grep after ||',
      command: 'echo Starting || grep error log.txt',
      expected: 'WARN'
    },
    {
      name: 'detects export after semicolon',
      command: 'echo Starting; export NODE_ENV=production',
      expected: 'WARN'
    },
{
  name: 'detects export after a single pipe',
  command: 'echo Starting | export NODE_ENV=production',
  expected: 'WARN'
},
{
  name: 'detects inline environment assignment after a single pipe',
  command: 'echo Starting | NODE_ENV=production node app.js',
  expected: 'WARN'
},
    {
      name: 'allows a basic Node.js command',
      command: 'node app.js',
      expected: 'PASS'
    },
    {
      name: 'allows npm test',
      command: 'npm test',
      expected: 'PASS'
    },
    {
      name: 'allows a Node command after &&',
      command: 'echo Starting && node app.js',
      expected: 'PASS'
    },

    {
      name: 'allows a Windows environment variable command',
      command: 'set NODE_ENV=production && node app.js',
      expected: 'PASS'
    },
    {
      name: 'detects chmod after &&',
      command: 'echo Preparing && chmod +x setup.sh',
      expected: 'WARN'
    },
    {
      name: 'detects touch after a semicolon',
      command: 'echo Preparing; touch output.txt',
      expected: 'WARN'
    },
    {
      name: 'allows a PowerShell-style environment variable',
      command: '$env:NODE_ENV="production"; node app.js',
      expected: 'PASS'
    },

    {
      name: 'allows a Windows copy command',
      command: 'copy source.txt destination.txt',
      expected: 'PASS'
    },
    {
      name: 'detects sed after &&',
      command: 'echo Preparing && sed -n "1p" file.txt',
      expected: 'WARN'
    },
    {
      name: 'detects awk after a semicolon',
      command: 'echo Preparing; awk "{print $1}" file.txt',
      expected: 'WARN'
    },
    {
      name: 'allows a Windows directory listing',
      command: 'dir',
      expected: 'PASS'
    },
    {
      name: 'allows a Windows directory creation command',
      command: 'mkdir output',
      expected: 'PASS'
    },

    {
      name: 'detects mkdir -p',
      command: 'mkdir -p dist/output',
      expected: 'WARN'
    },
    {
      name: 'detects mkdir -p after a single pipe',
      command: 'echo setup | mkdir -p build',
      expected: 'WARN'
    },
     {
      name: 'detects mkdir -p after a single pipe with extra spaces',
      command: 'echo setup |   mkdir -p build',
      expected: 'WARN'
    },
    {
      name: 'allows Windows echo command',
      command: 'echo Hello World',
      expected: 'PASS'
    },
    {
      name: 'allows Windows del command',
      command: 'del temp.txt',
      expected: 'PASS'
    },
    {
      name: 'allows Node.js command with arguments',
      command: 'node src/index.js --help',
      expected: 'PASS'
    },

    {
      name: 'detects cat command',
      command: 'cat README.md',
      expected: 'WARN'
    },
    {
  name: 'detects cat after a quoted echo argument and pipe',
  command: 'echo "Preparing files" | cat README.md',
  expected: 'WARN'
},
    {
      name: 'allows Unix command mentioned in quoted echo text',
      command: 'echo "Do not run rm -rf dist"',
      expected: 'PASS'
    },
   {
  name: 'allows Unix command text inside a quoted environment variable value',
 command: '$env:MY_MESSAGE = "please run rm -rf later"; node app.js',
  expected: 'PASS'
},
{
  name: 'allows Unix command text after an escaped quote',
  command: 'echo "Example: \\" rm -rf dist"',
  expected: 'PASS'
},
{
  name: 'allows Unix command after separator when only quoted echo text',
  command: 'echo "Example: && rm -rf dist"',
  expected: 'PASS'
},
{
  name: 'allows rm -rf text inside quoted echo before ampersand',
  command: 'echo "Example: rm -rf dist & harmless text"',
  expected: 'PASS'
},
{
  name: 'detects Unix delete command after quoted echo text and separator',
  command: 'echo "Example: && rm -rf dist" && rm -rf build',
  expected: 'WARN'
},
    {
      name: 'detects Unix delete command on a new line with indentation',
      command: 'echo Cleaning\n    rm -rf dist',
      expected: 'WARN'
    },
    {
  name: 'ignores Unix command text inside single-quoted echo text',
  command: "echo 'Example: && rm -rf dist'",
  expected: 'PASS'
},
{
  name: 'allows Unix command text in a quoted Node.js argument',
  command: 'node app.js "example rm -rf dist"',
  expected: 'PASS'
},
{
  name: 'allows quoted Unix command text after a pipe to Node.js',
  command: 'echo "example" | node app.js "grep error"',
  expected: 'PASS'
},
{
  name: 'allows rm -rf mentioned in quoted echo text after a pipe',
  command: 'echo "example text" | node -e "console.log(\'rm -rf dist\')"',
  expected: 'PASS'
},
{
  name: 'detects a real Unix command after a quoted argument',
  command: 'node app.js "hello world" && rm -rf dist',
  expected: 'WARN'
},
{
  name: 'detects Unix delete command after quoted text containing command name',
  command: 'node app.js "example rm -rf text" && rm -rf dist',
  expected: 'WARN'
},
{
  name: 'detects rm -rf after a quoted argument and pipe',
  command: 'echo "cleanup target" | rm -rf build',
  expected: 'WARN'
},
{
  name: 'allows Unix command name as a quoted Windows echo argument',
  command: 'echo "Please do not run rm -rf dist"',
  expected: 'PASS'
},
{
  name: 'detects grep after a single pipe',
  command: 'node app.js | grep error',
  expected: 'WARN'
},
{
  name: 'detects grep after a single pipe with extra spaces',
  command: 'node app.js |   grep error',
  expected: 'WARN'
},
{
  name: 'detects grep after a single ampersand with extra spaces',
  command: 'echo Starting &   grep error log.txt',
  expected: 'WARN'
},
{
  name: 'allows grep mentioned in quoted echo text after a pipe',
  command: 'echo "example" | echo "grep error"',
  expected: 'PASS'
},
{
  name: 'allows sed mentioned in quoted echo text',
  command: 'echo "sed is a Unix command"',
  expected: 'PASS'
},
{
  name: 'allows sed mentioned in quoted echo text after a pipe',
  command: 'echo "example" | echo "sed error"',
  expected: 'PASS'
},
{
  name: 'detects sed after a single pipe',
  command: 'cat app.log | sed s/error/warning/',
  expected: 'WARN'
},
{
  name: 'detects sed after a single ampersand with extra spaces',
  command: 'echo Starting &   sed s/error/warning/ app.log',
  expected: 'WARN'
},
{
  name: 'detects awk after a single pipe',
  command: 'cat app.log | awk "{print $1}"',
  expected: 'WARN'
},
{
  name: 'detects awk after a single ampersand with extra spaces',
  command: 'echo Starting &   awk "{print $1}" file.txt',
  expected: 'WARN'
},
{
  name: 'detects chmod after a single pipe',
  command: 'echo file.txt | chmod +x',
  expected: 'WARN'
},
{
  name: 'detects touch after a single pipe',
  command: 'echo file.txt | touch output.txt',
  expected: 'WARN'
},
{
  name: 'detects cp after a single pipe',
  command: 'echo file.txt | cp file.txt copy.txt',
  expected: 'WARN'
},
{
  name: 'allows grep inside a quoted Windows folder path',
  command: 'node app.js "C:\\Users\\Harsha\\grep\\project"',
  expected: 'PASS'
},
{
  name: 'detects Unix delete after a quoted Windows folder path',
  command: 'node app.js "C:\\Projects\\demo" && rm -rf dist',
  expected: 'WARN'
},
  ];

  for (const item of cases) {
    await t.test(item.name, () => {
      const root = makeProject({
        packageJson: {
          name: 'benchmark-demo',
          scripts: { check: item.command }
        },
        readme: '# Benchmark Demo'
      });

      try {
        const result = analyzeProject(root);
        const check = result.checks.find(
          (entry) => entry.title === 'Scripts reviewed for common Windows shell issues'
        );

        assert.ok(check, 'Windows shell check should exist');
        assert.equal(check.status, item.expected);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

test('allows a Windows command on a new line', () => {
  const root = makeProject({
    packageJson: {
      name: 'demo',
      scripts: {
        clean: 'echo Cleaning\n del dist'
      }
    },
    readme: '# Demo'
  });

  try {
    const result = analyzeProject(root);

    const windowsCheck = result.checks.find(
      (item) => item.title.includes('Windows shell')
    );

    assert.ok(windowsCheck);
    assert.equal(windowsCheck.status, 'PASS');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('does not suggest a Unix fix for quoted command text', () => {
  const root = makeProject({
    packageJson: {
      name: 'quoted-command-demo',
      scripts: {
        check: 'echo "Do not run rm -rf dist"'
      }
    },
    readme: '# Quoted Command Demo'
  });

  try {
    const result = analyzeProject(root);

    const windowsCheck = result.checks.find(
      (item) => item.title === 'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(windowsCheck, 'Windows shell check should exist');
    assert.equal(windowsCheck.status, 'PASS');
    assert.doesNotMatch(windowsCheck.message ?? '', /Suggested fix:/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('provides useful Windows fix suggestions for Unix commands', () => {
  const cases = [
    {
      command: 'grep error log.txt',
      suggestion: 'Select-String'
    },
    {
      command: 'sed -n "1p" file.txt',
      suggestion: 'PowerShell string methods'
    },
    {
  command: 'awk "{print $1}" file.txt',
  suggestion: 'PowerShell text processing'
    },
    {
  command: 'touch output.txt',
  suggestion: 'New-Item -ItemType File'
    },
    {
  command: 'cat README.md',
  suggestion: 'Get-Content'
    },
    {
  command: 'chmod +x script.sh',
  suggestion: 'Windows uses a different permission model'
    }
  ];

  for (const item of cases) {
    const root = makeProject({
      packageJson: {
        name: 'suggestion-demo',
        scripts: { check: item.command }
      },
      readme: '# Suggestion Demo'
    });

    try {
      const result = analyzeProject(root);
      const check = result.checks.find(
        (entry) =>
          entry.title ===
          'Scripts reviewed for common Windows shell issues'
      );

      assert.ok(check, 'Windows shell check should exist');
      assert.equal(check.status, 'WARN');
      
        assert.ok(
  check.detail.includes(item.suggestion),
  `Expected suggestion "${item.suggestion}" for ${item.command}`
);
       
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('detects missing files when Node.js commands include options', () => {
  const root = makeProject({
    packageJson: {
      name: 'option-demo',
      scripts: {
        start: 'node --watch server.js'
      }
    },
    readme: '# Option Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.equal(check.status, 'WARN');
  assert.ok(check.detail.includes('server.js'));

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects missing files when Node.js options have separate values', () => {
  const root = makeProject({
    packageJson: {
      name: 'option-value-demo',
      scripts: {
        start: 'node --conditions development --watch server.js'
      }
    },
    readme: '# Option Value Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.equal(check.status, 'WARN');
  assert.ok(check.detail.includes('server.js'));

  fs.rmSync(root, { recursive: true, force: true });
});

test('does not treat arguments after Node.js eval as entry files', () => {
  const root = makeProject({
    packageJson: {
      name: 'eval-argument-demo',
      scripts: {
        start: `node -e "console.log('hello')" some-argument`
      }
    },
    readme: '# Eval Argument Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(check);
  assert.equal(check.status, 'PASS');

  fs.rmSync(root, { recursive: true, force: true });
});


for (const [flag, command] of [
  ['-e', `node -e "console.log('hello')" some-argument`],
  ['--eval', `node --eval "console.log('hello')" some-argument`],
  ['-p', `node -p "1 + 1" some-argument`],
  ['--print', `node --print "1 + 1" some-argument`],
  ['--eval=', `node --eval="console.log('hello')" some-argument`],
  ['--print=', `node --print="1 + 1" some-argument`]
]) {
  test(`does not treat arguments after Node.js ${flag} as entry files`, () => {
    const root = makeProject({
      packageJson: {
        name: 'eval-argument-demo',
        scripts: {
          start: command
        }
      },
      readme: '# Eval Argument Demo'
    });

    const result = analyzeProject(root);
    const check = result.checks.find(
      (item) => item.title === 'Local script files exist'
    );

    assert.ok(check);
    assert.equal(check.status, 'PASS');

    fs.rmSync(root, { recursive: true, force: true });
  });
}


test('detects missing entry files after the Node.js env-file option', () => {
  const root = makeProject({
    packageJson: {
      name: 'env-file-option-demo',
      scripts: {
        start: 'node --env-file .env missing-entry-file'
      }
    },
    readme: '# Env File Option Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(check);
  assert.equal(check.status, 'WARN');
  assert.match(check.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});
test('detects missing entry files after the Node.js env-file-if-exists option', () => {
  const root = makeProject({
    packageJson: {
      name: 'env-file-if-exists-demo',
      scripts: {
        start: 'node --env-file-if-exists .env missing-entry-file'
      }
    },
    readme: '# Env File If Exists Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(check);
  assert.equal(check.status, 'WARN');
  assert.match(check.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects missing entry files after the Node.js watch-path option', () => {
  const root = makeProject({
    packageJson: {
      name: 'watch-path-demo',
      scripts: {
        start: 'node --watch-path src missing-entry-file'
      }
    },
    readme: '# Watch Path Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(check);
  assert.equal(check.status, 'WARN');
  assert.match(check.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects missing entry files after the Node.js debug-port option', () => {
  const root = makeProject({
    packageJson: {
      name: 'debug-port-demo',
      scripts: {
        start: 'node --debug-port 9229 missing-entry-file'
      }
    },
    readme: '# Debug Port Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(check);
  assert.equal(check.status, 'WARN');
  assert.match(check.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects missing entry files after an inline Node.js env-file option', () => {
  const root = makeProject({
    packageJson: {
      name: 'inline-env-file-demo',
      scripts: {
        start: 'node --env-file=.env missing-entry-file'
      }
    },
    readme: '# Inline Env File Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(check);
  assert.equal(check.status, 'WARN');
  assert.match(check.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('detects missing entry files after the Node.js argument separator', () => {
  const root = makeProject({
    packageJson: {
      name: 'argument-separator-demo',
      scripts: {
        start: 'node -- missing-entry-file'
      }
    },
    readme: '# Argument Separator Demo'
  });

  const result = analyzeProject(root);
  const check = result.checks.find(
    (item) => item.title === 'Local script files exist'
  );

  assert.ok(check);
  assert.equal(check.status, 'WARN');
  assert.match(check.detail, /missing-entry-file/);

  fs.rmSync(root, { recursive: true, force: true });
});

test('gives a clear recommendation when all checks pass', () => {
  const root = makeProject({
    packageJson: {
     name: 'all-pass-demo',
engines: { node: '>=22' },
scripts: { test: 'node --test' }
    }
  });

  const report = formatMarkdownReport(analyzeProject(root));

  assert.match(report, /No issues were detected by the current checks/i);

  fs.rmSync(root, { recursive: true, force: true });
});

test('CLI --help displays usage without analyzing a project', () => {
  const cliPath = path.resolve('src/cli.js');

  const result = spawnSync(
    process.execPath,
    [cliPath, '--help'],
    {
      encoding: 'utf8',
      timeout: 10000
    }
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage:/i);
  assert.match(result.stdout, /--run-tests/);
  assert.doesNotMatch(result.stdout, /CloneProof report for:/);
});

test('CLI rejects unknown options with a helpful error', () => {
  const cliPath = path.resolve('src/cli.js');

  const result = spawnSync(
    process.execPath,
    [cliPath, '--unknown'],
    {
      encoding: 'utf8',
      timeout: 10000
    }
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown option: --unknown/i);
  assert.match(result.stderr, /--help/);
  assert.doesNotMatch(result.stderr, /Project path does not exist/);
});

test('CLI rejects extra positional arguments', () => {
  const cliPath = path.resolve('src/cli.js');

  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      './sample-project',
      './cloneproof-report.md',
      'extra-argument'
    ],
    {
      encoding: 'utf8',
      timeout: 10000
    }
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Too many arguments/i);
  assert.match(result.stderr, /--help/);
  assert.doesNotMatch(result.stdout, /CloneProof report for:/);
});
test('detects missing scripts documented with npm.cmd', () => {
  const root = makeProject({
    packageJson: {
      name: 'windows-npm-demo',
      scripts: {
        test: 'node --test'
      }
    },
    readme: '# Windows Setup\n\nRun `npm.cmd run launch`.'
  });

  try {
    const result = analyzeProject(root);

    const documentationCheck = result.checks.find(
      (item) => item.title === 'README npm commands match package.json'
    );

    assert.ok(
      documentationCheck,
      'Expected README script verification to run'
    );

    assert.equal(documentationCheck.status, 'FAIL');
    assert.match(documentationCheck.detail, /launch/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('allows npm start when root server.js provides the default start', () => {
  const root = makeProject({
    packageJson: {
      name: 'default-start-demo',
      scripts: {
        test: 'node --test'
      }
    },
    readme: '# Demo\n\nStart with `npm start`.',
    extraFiles: {
      'server.js': 'console.log("server started");'
    }
  });

  try {
    const result = analyzeProject(root);

    const documentationCheck = result.checks.find(
      (item) => item.title === 'README npm commands match package.json'
    );

    assert.ok(documentationCheck);

    assert.notEqual(
      documentationCheck.status,
      'FAIL',
      'npm start should recognize the default root server.js behavior'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('allows npm run start with a root server.js', () => {
  const root = makeProject({
    packageJson: {
      name: 'default-run-start-demo',
      scripts: {
        test: 'node --test'
      }
    },
    readme: '# Demo\n\nRun `npm run start`.',
    extraFiles: {
      'server.js': 'console.log("server started");'
    }
  });

  try {
    const result = analyzeProject(root);

    const documentationCheck = result.checks.find(
      (item) => item.title === 'README npm commands match package.json'
    );

    assert.ok(documentationCheck);
    assert.notEqual(
      documentationCheck.status,
      'FAIL',
      'npm run start should recognize the default server.js behavior'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('explains npm shell context for Unix-style cleanup scripts', () => {
  const root = makeProject({
    packageJson: {
      name: 'shell-context-demo',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# Shell Context Demo'
  });

  try {
    const result = analyzeProject(root);

    const shellCheck = result.checks.find(
      (item) =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(shellCheck);
    assert.equal(shellCheck.status, 'WARN');

    // Explain the usual Windows npm execution context.
    assert.match(shellCheck.detail, /cmd\.exe/i);

    // Distinguish PowerShell advice from npm script replacements.
    assert.match(
      shellCheck.detail,
      /PowerShell/i
    );

    assert.match(
      shellCheck.detail,
      /not.*directly.*npm script/i
    );

    // Explain how to verify a potential correction.
    assert.match(
      shellCheck.detail,
      /rerun.*CloneProof/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reports a project-level PowerShell npm script-shell setting', () => {
  const root = makeProject({
    packageJson: {
      name: 'configured-shell-demo',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# Configured Shell Demo',
    extraFiles: {
      '.npmrc': 'script-shell=powershell.exe\n'
    }
  });

  try {
    const result = analyzeProject(root);

    const shellCheck = result.checks.find(
      (item) =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(shellCheck);
    assert.equal(shellCheck.status, 'WARN');

    // The project requests PowerShell as its npm script shell.
    assert.match(
      shellCheck.detail,
      /project.*script-shell.*powershell\.exe/i
    );

    // A project-level setting does not prove the effective shell.
    assert.match(
      shellCheck.detail,
      /effective shell.*not verified/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('uses the last active project npm script-shell setting', () => {
  const root = makeProject({
    packageJson: {
      name: 'npmrc-duplicate-demo',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# npmrc Duplicate Demo',
    extraFiles: {
      '.npmrc': [
        '# script-shell=cmd.exe',
        'script-shell=cmd.exe',
        '; script-shell=sh',
        'script-shell=powershell.exe'
      ].join('\n')
    }
  });

  try {
    const result = analyzeProject(root);

    const shellCheck = result.checks.find(
      (item) =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(shellCheck);
    assert.equal(shellCheck.status, 'WARN');

    assert.match(
      shellCheck.detail,
      /project.*script-shell.*powershell\.exe/i
    );

    assert.doesNotMatch(
      shellCheck.detail,
      /requests cmd\.exe/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('does not treat an unresolved npm script-shell variable as a verified shell', () => {
  const root = makeProject({
    packageJson: {
      name: 'npmrc-unresolved-shell-demo',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# Unresolved Shell Demo',
    extraFiles: {
      '.npmrc': 'script-shell=${CUSTOM_SHELL}\n'
    }
  });

  try {
    const result = analyzeProject(root);

    const shellCheck = result.checks.find(
      (item) =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(shellCheck);
    assert.equal(shellCheck.status, 'WARN');

    assert.match(
      shellCheck.detail,
      /script-shell/i
    );

    assert.match(
      shellCheck.detail,
      /unresolved|unknown|cannot determine/i
    );

    assert.doesNotMatch(
      shellCheck.detail,
      /verified shell.*CUSTOM_SHELL/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('recommends an npm-script-compatible fix for default Windows shell', () => {
  const root = makeProject({
    packageJson: {
      name: 'cmd-shell-fix-demo',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# CMD Shell Fix Demo'
  });

  try {
    const result = analyzeProject(root);

    const shellCheck = result.checks.find(
      (item) =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(shellCheck);
    assert.equal(shellCheck.status, 'WARN');

    // The recommendation should acknowledge npm's default Windows shell.
    assert.match(shellCheck.detail, /cmd\.exe/i);

    // Suggest a portable alternative rather than only a PowerShell command.
    assert.match(
      shellCheck.detail,
      /portable.*Node\.js|Node\.js.*portable/i
    );

    // Warn users to verify a destructive operation's target.
    assert.match(shellCheck.detail, /verify.*target path/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('provides PowerShell-aware cleanup guidance when requested', () => {
  const root = makeProject({
    packageJson: {
      name: 'powershell-fix-demo',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# PowerShell Fix Demo',
    extraFiles: {
      '.npmrc': 'script-shell=powershell.exe\n'
    }
  });

  try {
    const result = analyzeProject(root);

    const shellCheck = result.checks.find(
      (item) =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(shellCheck);
    assert.equal(shellCheck.status, 'WARN');

    assert.match(
      shellCheck.detail,
      /PowerShell Remove-Item -Recurse -Force/i
    );

    assert.match(
      shellCheck.detail,
      /effective npm shell has not been verified/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('avoids assuming a shell when npm configuration is unresolved', () => {
  const root = makeProject({
    packageJson: {
      name: 'unknown-shell-fix-demo',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# Unknown Shell Fix Demo',
    extraFiles: {
      '.npmrc': 'script-shell=${CUSTOM_SHELL}\n'
    }
  });

  try {
    const result = analyzeProject(root);

    const shellCheck = result.checks.find(
      (item) =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(shellCheck);
    assert.equal(shellCheck.status, 'WARN');

    assert.match(
      shellCheck.detail,
      /effective shell is unknown/i
    );

    assert.match(
      shellCheck.detail,
      /portable Node\.js/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('qualifies copy advice for the default Windows npm shell', () => {
  const root = makeProject({
    packageJson: {
      name: 'default-shell-copy-demo',
      scripts: { build: 'cp source.txt destination.txt' }
    },
    readme: '# Default Shell Copy Demo'
  });

  try {
    const result = analyzeProject(root);
    const check = result.checks.find(
      (item) => item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(check);
    assert.equal(check.status, 'WARN');
    assert.match(check.detail, /portable alternative/i);
    assert.match(check.detail, /cmd\.exe/i);
    assert.match(check.detail, /not a direct cmd\.exe replacement/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('qualifies copy advice when PowerShell is requested', () => {
  const root = makeProject({
    packageJson: {
      name: 'powershell-copy-demo',
      scripts: { build: 'cp source.txt destination.txt' }
    },
    readme: '# PowerShell Copy Demo',
    extraFiles: {
      '.npmrc': 'script-shell=powershell.exe\n'
    }
  });

  try {
    const result = analyzeProject(root);
    const check = result.checks.find(
      (item) => item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(check);
    assert.equal(check.status, 'WARN');
    assert.match(check.detail, /Copy-Item/i);
    assert.match(
      check.detail,
      /effective npm script shell has not been verified/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('avoids PowerShell-specific copy advice for a custom shell', () => {
  const root = makeProject({
    packageJson: {
      name: 'custom-shell-copy-demo',
      scripts: { build: 'cp source.txt destination.txt' }
    },
    readme: '# Custom Shell Copy Demo',
    extraFiles: {
      '.npmrc': 'script-shell=/bin/sh\n'
    }
  });

  try {
    const result = analyzeProject(root);
    const check = result.checks.find(
      (item) => item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(check);
    assert.equal(check.status, 'WARN');
    assert.match(check.detail, /custom npm script shell/i);
    assert.match(check.detail, /portable alternative/i);
    assert.doesNotMatch(check.detail, /PowerShell Copy-Item/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('accepts a valid npm lockfile JSON object', () => {
  const root = makeProject({
    packageJson: {
      name: 'valid-lockfile-demo',
      version: '1.0.0'
    },
    readme: '# Valid Lockfile Demo',
    extraFiles: {
      'package-lock.json': JSON.stringify({
        name: 'valid-lockfile-demo',
        version: '1.0.0',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': {
            name: 'valid-lockfile-demo',
            version: '1.0.0'
          }
        }
      })
    }
  });

  try {
    const result = analyzeProject(root);

    const lockCheck = result.checks.find(
      (item) => item.title === 'npm lockfile JSON validity'
    );

    assert.ok(lockCheck);
    assert.equal(lockCheck.status, 'PASS');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('detects malformed npm lockfile JSON', () => {
  const root = makeProject({
    packageJson: {
      name: 'invalid-lockfile-demo',
      version: '1.0.0'
    },
    readme: '# Invalid Lockfile Demo',
    extraFiles: {
      'package-lock.json': '{invalid json'
    }
  });

  try {
    const result = analyzeProject(root);

    const lockCheck = result.checks.find(
      (item) => item.title === 'npm lockfile integrity'
    );

    assert.ok(lockCheck);
    assert.equal(lockCheck.status, 'FAIL');
    assert.match(lockCheck.detail, /invalid JSON/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects npm lockfiles containing a JSON array', () => {
  const root = makeProject({
    packageJson: {
      name: 'array-lockfile-demo',
      version: '1.0.0'
    },
    readme: '# Array Lockfile Demo',
    extraFiles: {
      'package-lock.json': '[]'
    }
  });

  try {
    const result = analyzeProject(root);

    const lockCheck = result.checks.find(
      (item) => item.title === 'npm lockfile integrity'
    );

    assert.ok(lockCheck);
    assert.equal(lockCheck.status, 'FAIL');
    assert.match(lockCheck.detail, /JSON object/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('accepts matching npm lockfile dependency declarations', () => {
  const root = makeProject({
    packageJson: {
      name: 'matching-dependencies-demo',
      version: '1.0.0',
      dependencies: { express: '^5.0.0' }
    },
    readme: '# Matching Dependencies',
    extraFiles: {
      'package-lock.json': JSON.stringify({
        name: 'matching-dependencies-demo',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': {
            name: 'matching-dependencies-demo',
            version: '1.0.0',
            dependencies: { express: '^5.0.0' }
          }
        }
      })
    }
  });

  try {
    const result = analyzeProject(root);

    const lockCheck = result.checks.find(
      item => item.title === 'npm lockfile dependency synchronization'
    );

    assert.ok(lockCheck);
    assert.equal(lockCheck.status, 'PASS');
    assert.match(lockCheck.detail, /Direct dependency declarations match/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('detects conflicting npm dependency declarations', () => {
  const root = makeProject({
    packageJson: {
      name: 'conflicting-dependencies-demo',
      version: '1.0.0',
      dependencies: { express: '^5.0.0' }
    },
    readme: '# Conflicting Dependencies',
    extraFiles: {
      'package-lock.json': JSON.stringify({
        name: 'conflicting-dependencies-demo',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': {
            name: 'conflicting-dependencies-demo',
            version: '1.0.0',
            dependencies: { express: '^4.0.0' }
          }
        }
      })
    }
  });

  try {
    const result = analyzeProject(root);

    const lockCheck = result.checks.find(
      item => item.title === 'npm lockfile dependency synchronization'
    );

    assert.ok(lockCheck);
    assert.equal(lockCheck.status, 'FAIL');
    assert.match(lockCheck.detail, /express/i);
    assert.match(lockCheck.detail, /\^5\.0\.0/);
    assert.match(lockCheck.detail, /\^4\.0\.0/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('detects a dependency missing from the npm lockfile root', () => {
  const root = makeProject({
    packageJson: {
      name: 'missing-locked-dependency-demo',
      version: '1.0.0',
      dependencies: { express: '^5.0.0' }
    },
    readme: '# Missing Locked Dependency',
    extraFiles: {
      'package-lock.json': JSON.stringify({
        name: 'missing-locked-dependency-demo',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': {
            name: 'missing-locked-dependency-demo',
            version: '1.0.0'
          }
        }
      })
    }
  });

  try {
    const result = analyzeProject(root);

    const lockCheck = result.checks.find(
      item => item.title === 'npm lockfile dependency synchronization'
    );

    assert.ok(lockCheck);
    assert.equal(lockCheck.status, 'FAIL');
    assert.match(lockCheck.detail, /express/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('warns when npm lockfile root declarations cannot be compared', () => {
  const root = makeProject({
    packageJson: {
      name: 'unsupported-lockfile-demo',
      version: '1.0.0',
      dependencies: { express: '^5.0.0' }
    },
    readme: '# Unsupported Lockfile',
    extraFiles: {
      'package-lock.json': JSON.stringify({
        name: 'unsupported-lockfile-demo',
        version: '1.0.0',
        lockfileVersion: 1,
        dependencies: {
          express: { version: '5.0.0' }
        }
      })
    }
  });

  try {
    const result = analyzeProject(root);

    const lockCheck = result.checks.find(
      item => item.title === 'npm lockfile dependency synchronization'
    );

    assert.ok(lockCheck);
    assert.equal(lockCheck.status, 'WARN');
    assert.match(lockCheck.detail, /could not compare/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('warns when a direct registry dependency lacks a lockfile package entry', () => {
  const root = makeProject({
    packageJson: {
      name: 'missing-package-entry-demo',
      version: '1.0.0',
      dependencies: {
        express: '^5.0.0'
      }
    },
    readme: '# Missing Package Entry Demo',
    extraFiles: {
      'package-lock.json': JSON.stringify({
        name: 'missing-package-entry-demo',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': {
            name: 'missing-package-entry-demo',
            version: '1.0.0',
            dependencies: {
              express: '^5.0.0'
            }
          }
        }
      })
    }
  });

  try {
    const result = analyzeProject(root);

    const entryCheck = result.checks.find(
      item => item.title === 'npm lockfile package entries'
    );

    assert.ok(entryCheck);
    assert.equal(entryCheck.status, 'WARN');
    assert.match(entryCheck.detail, /node_modules\/express/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('passes when a direct registry dependency has a lockfile package entry', () => {
  const root = makeProject({
    packageJson: {
      name: 'present-package-entry-demo',
      version: '1.0.0',
      dependencies: {
        express: '^5.0.0'
      }
    },
    readme: '# Present Package Entry Demo',
    extraFiles: {
      'package-lock.json': JSON.stringify({
        name: 'present-package-entry-demo',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': {
            name: 'present-package-entry-demo',
            version: '1.0.0',
            dependencies: {
              express: '^5.0.0'
            }
          },
          'node_modules/express': {
            version: '5.0.0'
          }
        }
      })
    }
  });

  try {
    const result = analyzeProject(root);

    const entryCheck = result.checks.find(
      item => item.title === 'npm lockfile package entries'
    );

    assert.ok(entryCheck);
    assert.equal(entryCheck.status, 'PASS');
    assert.match(
      entryCheck.detail,
      /No expected direct registry dependency package entries are missing/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('assigns stable IDs to registered findings', () => {
  const root = makeProject({
    packageJson: {
      name: 'stable-finding-ids-demo',
      version: '1.0.0',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# Stable Finding IDs Demo'
  });

  try {
    const first = analyzeProject(root);
    const second = analyzeProject(root);

    const firstFinding = first.checks.find(
      item => item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    const secondFinding = second.checks.find(
      item => item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(firstFinding);
    assert.ok(secondFinding);

    assert.equal(firstFinding.id, 'CP-WIN-001');
    assert.equal(secondFinding.id, 'CP-WIN-001');

    assert.equal(firstFinding.id, secondFinding.id);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('preserves legacy finding fields alongside structured metadata', () => {
  const root = makeProject({
    packageJson: {
      name: 'structured-finding-demo',
      version: '1.0.0'
    },
    readme: '# Structured Finding Demo'
  });

  try {
    const result = analyzeProject(root);

    assert.ok(result.checks.length > 0);

    for (const finding of result.checks) {
      assert.equal(typeof finding.status, 'string');
      assert.equal(typeof finding.title, 'string');
      assert.equal(typeof finding.detail, 'string');

      assert.ok(Object.hasOwn(finding, 'id'));
      assert.ok(Object.hasOwn(finding, 'evidence'));
      assert.ok(Object.hasOwn(finding, 'recommendation'));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('generates a valid structured JSON report', () => {
  const root = makeProject({
    packageJson: {
      name: 'json-report-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      }
    },
    readme: '# JSON Report Demo\n\nRun `npm test`.'
  });

  try {
    const result = analyzeProject(root);
    const jsonText = formatJsonReport(result);
    const report = JSON.parse(jsonText);

    assert.equal(report.schemaVersion, '1.0.0');
    assert.equal(report.tool, 'CloneProof');
    assert.equal(report.project.name, 'json-report-demo');
    assert.equal(report.project.root, root);

    assert.ok(Array.isArray(report.findings));
    assert.equal(report.findings.length, result.checks.length);

    assert.deepEqual(report.summary, result.summary);
    assert.ok(!Number.isNaN(Date.parse(report.generatedAt)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('preserves finding metadata in JSON without breaking Markdown', () => {
  const root = makeProject({
    packageJson: {
      name: 'json-metadata-demo',
      version: '1.0.0',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# JSON Metadata Demo'
  });

  try {
    const result = analyzeProject(root);

    const jsonReport = JSON.parse(formatJsonReport(result));
    const markdownReport = formatMarkdownReport(result);

    const jsonFinding = jsonReport.findings.find(
      item =>
        item.title ===
        'Scripts reviewed for common Windows shell issues'
    );

    assert.ok(jsonFinding);
    assert.equal(jsonFinding.id, 'CP-WIN-001');

    assert.equal(typeof jsonFinding.status, 'string');
    assert.equal(typeof jsonFinding.title, 'string');
    assert.equal(typeof jsonFinding.detail, 'string');

    assert.ok(Object.hasOwn(jsonFinding, 'evidence'));
    assert.ok(Object.hasOwn(jsonFinding, 'recommendation'));

    assert.match(
      markdownReport,
      /CloneProof Setup Verification Report/
    );

    assert.match(markdownReport, /Detailed Findings/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('ignores hypothetical README npm commands', () => {
  const root = makeProject({
    packageJson: {
      name: 'hypothetical-readme-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      }
    },
    readme:
      '# Hypothetical README Demo\n\n' +
      'Run `npm test` to check the project.\n\n' +
      'For example, if the README documents `npm run dev` ' +
      'and package.json defines a dev script, CloneProof can compare them.'
  });

  try {
    const result = analyzeProject(root);

    const finding = result.checks.find(
      item => item.title === 'README npm commands match package.json'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'PASS');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('detects missing scripts in runnable README examples', () => {
  const root = makeProject({
    packageJson: {
      name: 'simple-example-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      }
    },
    readme:
      '# Simple Example Demo\n\n' +
      'Run `npm test` to check the project.\n\n' +
      'For example, you can run `npm run dev` to start development.'
  });

  try {
    const result = analyzeProject(root);

    const finding = result.checks.find(
      item => item.title === 'README npm commands match package.json'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'FAIL');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});



test('still detects a missing npm script in real README instructions', () => {
  const root = makeProject({
    packageJson: {
      name: 'actual-readme-command-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      }
    },
    readme:
      '# Actual README Command Demo\n\n' +
      'To start development, run `npm run dev`.'
  });

  try {
    const result = analyzeProject(root);

    const finding = result.checks.find(
      item => item.title === 'README npm commands match package.json'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'FAIL');
    assert.match(finding.detail, /dev/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('detects missing scripts documented with npm run-script', () => {
  const root = makeProject({
    packageJson: {
      name: 'run-script-readme-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      }
    },
    readme:
      '# Run Script README Demo\n\n' +
      'To start development, run `npm run-script dev`.'
  });

  try {
    const result = analyzeProject(root);

    const finding = result.checks.find(
      item => item.title === 'README npm commands match package.json'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'FAIL');
    assert.match(finding.detail, /dev/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('includes structured evidence for Windows script warnings', () => {
  const root = makeProject({
    packageJson: {
      name: 'windows-evidence-demo',
      version: '1.0.0',
      scripts: {
        clean: 'rm -rf dist'
      }
    },
    readme: '# Windows Evidence Demo'
  });

  try {
    const result = analyzeProject(root);

    const finding = result.checks.find(
      item => item.id === 'CP-WIN-001'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'WARN');

    assert.equal(finding.evidence.file, 'package.json');
    assert.equal(finding.evidence.scripts.clean, 'rm -rf dist');

    assert.equal(
      finding.evidence.configuredScriptShell,
      null
    );

    assert.equal(typeof finding.recommendation, 'string');
    assert.match(finding.recommendation, /Windows/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('CLI generates a valid JSON report with --format json', () => {
  const root = makeProject({
    packageJson: {
      name: 'cli-json-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      }
    },
    readme: '# CLI JSON Demo\n\nRun `npm test`.'
  });

  const reportPath = path.join(root, 'report.json');

  try {
    const cliPath = path.resolve('src/cli.js');

    const execution = spawnSync(
      process.execPath,
      [cliPath, root, reportPath, '--format', 'json'],
      { encoding: 'utf8' }
    );

    assert.equal(execution.status, 0, execution.stderr);
    assert.ok(fs.existsSync(reportPath));

    const report = JSON.parse(
      fs.readFileSync(reportPath, 'utf8')
    );

    assert.equal(report.schemaVersion, '1.0.0');
    assert.equal(report.project.name, 'cli-json-demo');
    assert.ok(Array.isArray(report.findings));

    assert.match(execution.stdout, /Full JSON report saved to:/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('CLI compares a current scan with a previous JSON report', () => {
  const root = makeProject({
    packageJson: {
      name: 'cli-comparison-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --test'
      }
    },
    readme: '# CLI Comparison Demo\n\nRun `npm test`.'
  });

  const previousPath = path.join(root, 'previous.json');
  const currentPath = path.join(root, 'current.json');

  try {
    const cliPath = path.resolve('src/cli.js');

    const first = spawnSync(
      process.execPath,
      [cliPath, root, previousPath, '--format', 'json'],
      { encoding: 'utf8' }
    );

    assert.equal(first.status, 0, first.stderr);
    assert.ok(fs.existsSync(previousPath));

    const second = spawnSync(
      process.execPath,
      [
        cliPath,
        root,
        currentPath,
        '--format',
        'json',
        '--compare',
        previousPath
      ],
      { encoding: 'utf8' }
    );

    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /--- Report Comparison ---/);
    assert.match(second.stdout, /Resolved: 0/);
    assert.match(second.stdout, /New issues: 0/);
    assert.match(second.stdout, /Persistent: 1/);
    assert.match(second.stdout, /Status changes: 0/);

    assert.ok(fs.existsSync(currentPath));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('CLI execution finding has a stable ID and structured evidence', {
  skip: process.platform !== 'win32'
}, () => {
  const root = makeProject({
    packageJson: {
      name: 'execution-id-demo',
      version: '1.0.0',
      scripts: {
        test: 'node --version'
      }
    },
    readme: '# Execution ID Demo\n\nRun `npm test`.'
  });

  const reportPath = path.join(root, 'execution.json');

  try {
    const cliPath = path.resolve('src/cli.js');

    const execution = spawnSync(
      process.execPath,
      [cliPath, root, reportPath, '--format', 'json', '--run-tests'],
      { encoding: 'utf8', timeout: 15000 }
    );

    assert.equal(execution.status, 0, execution.stderr);
    assert.ok(fs.existsSync(reportPath));

    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));

    const finding = report.findings.find(
      item => item.id === 'CP-EXEC-001'
    );

    assert.ok(finding);
    assert.equal(finding.status, 'PASS');
    assert.equal(finding.evidence.script, 'test');
    assert.equal(finding.evidence.executed, true);
    assert.equal(finding.evidence.success, true);
    assert.equal(finding.recommendation, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
