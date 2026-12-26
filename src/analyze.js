import fs from 'node:fs';
import path from 'node:path';
import semver from 'semver';

const LOCKFILES = [
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'npm-shrinkwrap.json', manager: 'npm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'bun.lock', manager: 'bun' },
  { file: 'bun.lockb', manager: 'bun' }
];

const FINDING_IDS = Object.freeze({
  'package.json exists and is valid': 'CP-SETUP-003',
  'README.md exists': 'CP-SETUP-004',
  'Package scripts are defined': 'CP-SCRIPT-001',
  'README npm commands match package.json': 'CP-SCRIPT-002',
  'Local script files exist': 'CP-SCRIPT-003',
  'Node.js version is documented': 'CP-NODE-002',
  'Exact Node.js version declarations are consistent': 'CP-NODE-003',
  'Node.js version declarations are compatible': 'CP-NODE-004',
  'Project folder exists': 'CP-SETUP-001',
  'Package metadata is valid': 'CP-SETUP-002',
  'Node.js version compatibility': 'CP-NODE-001',
  'Dependency lockfile exists': 'CP-LOCK-001',
  'Dependency lockfile check': 'CP-LOCK-002',
  'Package manager and lockfile are consistent': 'CP-LOCK-003',
  'Declared dependencies are installed': 'CP-DEPS-001',
  'npm lockfile JSON validity': 'CP-LOCK-004',
  'npm lockfile integrity': 'CP-LOCK-005',
  'npm lockfile dependency synchronization': 'CP-LOCK-006',
  'npm lockfile package entries': 'CP-LOCK-007',
  'Scripts reviewed for common Windows shell issues': 'CP-WIN-001'
});

function check(status, title, detail, options = {}) {
  return {
    id: FINDING_IDS[title] ?? null,
    status,
    title,
    detail,
    evidence: options.evidence ?? null,
    recommendation: options.recommendation ?? null
  };
}

function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function hasNodeVersionDeclaration(root, pkg) {
  const enginesNode =
    typeof pkg?.engines?.node === 'string' && pkg.engines.node.trim();

  const nvmrcVersion = readText(path.join(root, '.nvmrc'))?.trim();
  const nodeVersion = readText(path.join(root, '.node-version'))?.trim();

  return Boolean(enginesNode || nvmrcVersion || nodeVersion);
}
function findDocumentedNpmScripts(readmeText) {
  const found = new Set();
  const runScriptPattern = /\bnpm(?:\.cmd)?\s+run(?:-script)?\s+([a-zA-Z0-9:_-]+)\b/g;
  const directScriptPattern = /\bnpm(?:\.cmd)?\s+(test|start|stop|restart)\b/g;
  // A generated Express application has its own package.json.
  // Commands in that application's setup example do not refer
  // to the repository currently being analyzed.
  const lines = readmeText.split(/\r?\n/);
  let inGeneratedAppExample = false;

  const relevantLines = [];

  for (const line of lines) {
    // Detect an Express Generator command that creates a separate app.
    if (/^\s*express\s+\S+.*&&\s*cd\s+\S+/.test(line)) {
      inGeneratedAppExample = true;
    }

    // A new section marks the end of this generated-app example.
    if (/^#{1,6}\s+/.test(line) && inGeneratedAppExample) {
      inGeneratedAppExample = false;
    }

    if (!inGeneratedAppExample) {
      relevantLines.push(line);
    }
  }

    // Ignore clearly hypothetical examples rather than treating them
  // as instructions for the repository being analyzed.
  const instructionLines = relevantLines.filter((line) => {
    const normalized = line
      .replace(/^\s*>\s*/, '')
      .replace(/^\s*[-*]\s+/, '')
      .trim();

    return !/^(?:for example|for instance|e\.g\.)\b/i.test(normalized) ||
      !/\bif\b/i.test(normalized);
  });

    const relevantText = instructionLines
    .join('\n')
    .replace(/`\s*\r?\n\s*/g, ' ');

  let match;

  while ((match = runScriptPattern.exec(relevantText)) !== null) {
    found.add(match[1]);
  }

  while ((match = directScriptPattern.exec(relevantText)) !== null) {
    found.add(match[1]);
  }

  return [...found];
}
function findMissingNodeScriptFiles(root, scripts = {}) {
  const missing = [];

  const optionsWithValues = new Set([
    '-r',
    '--require',
    '-e',
    '--eval',
    '-p',
    '--print',
    '--import',
    '--loader',
    '--experimental-loader',
    '--conditions',
    '-C',
    '--input-type',
    '--inspect-port',
    '--title',
    '--diagnostic-dir',
    '--env-file',
    '--env-file-if-exists',
    '--watch-path',
    '--debug-port'
  ]);

  for (const [scriptName, command] of Object.entries(scripts)) {
    if (typeof command !== 'string') continue;

    const tokens = command.match(/"[^"]*"|'[^']*'|[^\s]+/g) || [];
    const executable = tokens.shift()?.replace(/^["']|["']$/g, '').toLowerCase();
    const executableName = executable?.split(/[\\/]/).pop();
    if (!['node', 'node.exe'].includes(executableName)) continue;

    let fileName = null;
    while (tokens.length > 0) {
      const value = tokens.shift().replace(/^["']|["']$/g, '');

      if (value === '--') {
        fileName = tokens.shift()?.replace(/^["']|["']$/g, '') || null;
        break;
      }

      if (
        ['-e', '--eval', '-p', '--print'].includes(value) ||
        value.startsWith('--eval=') ||
        value.startsWith('--print=')
      ) {
        fileName = null;
        break;
      }

      if (value.startsWith('-')) {
        if (optionsWithValues.has(value) && tokens.length > 0) {
          tokens.shift();
        }
        continue;
      }

      fileName = value;
      break;
    }

    if (
      !fileName ||
      (path.extname(fileName) && !/\.(?:c?js|mjs)$/i.test(fileName))
    ) {
      continue;
    }

    if (/^[a-z]+:/i.test(fileName)) continue;

    const filePath = path.resolve(root, fileName);
    const relativePath = path.relative(root, filePath);

    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      continue;
    }

    if (!fs.existsSync(filePath)) {
      missing.push(
        `Script "${scriptName}" references missing file "${fileName}".`
      );
    }
  }

  return missing;
}

function getBaseWindowsFixSuggestion(command, projectShell = null) {
    if (/\brm\s+-(?:rf|fr|r|R)\b/i.test(command)) {
    const portableFix =
      'For a portable Node.js approach, consider fs.rmSync() ' +
      'with recursive and force options in a reviewed cleanup script. ' +
      'Verify the target path before deleting anything. ';

    const unresolvedShell =
      typeof projectShell === 'string' &&
      /\$\{[^}]+\}/.test(projectShell);

    if (unresolvedShell) {
      return portableFix +
        'The project script-shell setting contains an unresolved variable. ' +
        'The effective shell is unknown, so do not assume that PowerShell ' +
        'or cmd.exe commands will work.';
    }

    if (typeof projectShell === 'string' &&
        /(?:^|[\\/])(?:powershell|pwsh)(?:\.exe)?$/i.test(projectShell)) {
      return portableFix +
        'The project .npmrc requests PowerShell. ' +
        'PowerShell Remove-Item -Recurse -Force may be suitable, ' +
        'but the effective npm shell has not been verified.';
    }

    if (projectShell) {
      return portableFix +
        'The project requests a custom npm script shell. ' +
        'Verify its syntax and effective configuration before ' +
        'applying a shell-specific replacement.';
    }

    return portableFix +
      'Windows npm scripts normally use cmd.exe. ' +
      'PowerShell Remove-Item -Recurse -Force is an alternative ' +
      'only when PowerShell is explicitly invoked or configured.';
  }

  if (/\bcp\s+/i.test(command)) {
    return 'Consider PowerShell Copy-Item, and verify the source and destination paths.';
  }

  if (/\bmv\s+/i.test(command)) {
    return 'Consider PowerShell Move-Item, and verify the source and destination paths.';
  }

  if (/\bmkdir\s+-p\b/i.test(command)) {
    return 'Consider PowerShell New-Item -ItemType Directory -Force.';
  }

  if (/\bexport\s+[A-Za-z_][A-Za-z0-9_]*=/i.test(command)) {
    return 'In PowerShell, set an environment variable with $env:NAME = "value".';
  }

  if (/\bgrep\b/i.test(command)) {
    return 'Replace grep with PowerShell Select-String -Path <file> -Pattern <text> to search file contents.';
  }

  if (/\bsed\b/i.test(command)) {
    return 'Consider PowerShell string methods such as -replace for text replacement; use Get-Content -Raw and Set-Content when updating files.';
  }

  if (/\bawk\b/i.test(command)) {
    return 'Consider PowerShell text processing with ForEach-Object for line processing, or Import-Csv for CSV data.';
  }

  if (/\btouch\b/i.test(command)) {
    return 'To create a file in PowerShell, consider New-Item -ItemType File. Note that touch can also update timestamps, so verify the intended behavior.';
  }

  if (/\bcat\b/i.test(command)) {
    return 'To display file contents in PowerShell, consider Get-Content. Verify whether the original command uses other cat features.';
  }

  if (/\bchmod\b/i.test(command)) {
    return 'Windows uses a different permission model. For chmod +x, check whether executable permissions are actually needed. For access permissions, review Windows ACLs and icacls; there is no universal direct replacement.';
  }
  return 'Review this command for Windows shell compatibility and test it before running.';
}

// ✅ PASTE THE NEW FUNCTION BELOW THIS LINE

function getWindowsFixSuggestion(command, projectShell = null) {
  const originalAdvice = getBaseWindowsFixSuggestion(
    command,
    projectShell
  );

  // Cleanup commands already have dedicated shell-aware guidance.
  if (/\brm\s+-(?:rf|fr|r|R)\b/i.test(command)) {
    return originalAdvice;
  }

  const portableAdvice =
    'Portable alternative: consider implementing the operation ' +
    'in a reviewed Node.js script using appropriate built-in APIs. ' +
    'Check that the replacement preserves the original behavior. ';

  const unresolvedShell =
    typeof projectShell === 'string' &&
    /\$\{[^}]+\}/.test(projectShell);

  if (unresolvedShell) {
    return portableAdvice +
      'The project script-shell setting contains an unresolved variable. ' +
      'The effective shell is unknown. Do not assume PowerShell or ' +
      'cmd.exe commands are compatible. Verify the configuration first.';
  }

  const requestsPowerShell =
    typeof projectShell === 'string' &&
    /(?:^|[\\/])(?:powershell|pwsh)(?:\.exe)?$/i.test(
      projectShell
    );

  if (requestsPowerShell) {
    return originalAdvice + ' ' +
      'This recommendation assumes PowerShell syntax. ' +
      'The project .npmrc requests PowerShell, but the effective ' +
      'npm script shell has not been verified.';
  }

  if (projectShell) {
    return portableAdvice +
      'The project requests a custom npm script shell. ' +
      'Verify its actual configuration and command syntax before ' +
      'choosing a shell-specific replacement.';
  }

  return portableAdvice +
    'Windows npm scripts normally use cmd.exe. ' +
    'The following is a PowerShell-specific alternative, not a ' +
    'direct cmd.exe replacement: ' +
    originalAdvice;
}


// ✅ YOUR EXISTING FUNCTION STAYS BELOW

function removeQuotedText(command) {
  return command.replace(
    /(["'])(?:\\.|(?!\1)[^\\])*\1/g,
    (quotedText, quote, offset, source) => {
      // Keep quoted values used in environment assignments, such as NAME="hello world".
      if (source[offset - 1] === '=') {
        return quotedText;
      }

      // Remove other quoted text to avoid false positives.
      return '';
    }
  );
}
function removeAllQuotedText(command) {
  return command.replace(
    /(["'])(?:\\.|(?!\1)[^\\])*\1/g,
    ''
  );
}
function getProjectNpmScriptShell(root) {
  const npmrcText = readText(path.join(root, '.npmrc'));

  if (npmrcText === null) {
    return null;
  }

  let configuredShell = null;

  for (const line of npmrcText.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) {
      continue;
    }

    const match = trimmed.match(/^script-shell\s*=\s*(.*)$/i);

    if (match) {
      configuredShell = match[1].trim().replace(/^["']|["']$/g, '');
    }
  }

  return configuredShell || null;
}

function findPotentialWindowsScriptIssues(scripts = {}, projectShell = null) {
const issues = [];


const patterns = [
  {
    regex: /(?:^|\(\s*|&&\s*|&\s*|\|\|\s*|(?<!\|)\|(?!\|)|;\s*|\n)\s*rm\s+-(?:rf|fr|r|R)\b/i,
    why: '`rm` with recursive or force-delete flags is a Unix-style delete command.'
  },
  {
    regex: /(?:^|\(\s*|&&\s*|&\s*|\|\|\s*|(?<!\|)\|(?!\|)|;\s*|\n)\s*(?:cp|mv)\s+/i,
    why: '`cp` or `mv` may not be available in the default Windows npm shell (cmd.exe).'
  },
  {
    regex: /(?:^|\(\s*|&&\s*|&\s*|\|\|\s*|(?<!\|)\|(?!\|)|;\s*|\n)\s*(?:grep|sed|awk|chmod|touch|cat|cp)\b|(?:^|\(\s*|&&\s*|&\s*|\|\|\s*|(?<!\|)\|(?!\|)|;\s*|\n)\s*mkdir\s+-p\b/i,
    why: 'A Unix utility or option may not be available in the default Windows npm shell (cmd.exe).'
  },
  {
    regex: /(?:^|\(\s*|&&\s*|&\s*|\|\|\s*|(?<!\|)\|(?!\|)|;\s*|\n)\s*export\s+[A-Za-z_][A-Za-z0-9_]*=/i,
    why: '`export NAME=value` is Unix shell syntax.'
  },
  {
    regex: /(?:^|\(\s*|&&\s*|&\s*|\|\|\s*|(?<!\|)\|(?!\|)|;\s*|\n)\s*[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s+[A-Za-z0-9_.-]+\b/i,
    why: 'Setting an environment variable before a command this way is Unix shell syntax.'
  }
];



  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command !== 'string') continue;

    for (const { regex, why } of patterns) {
              let shellWrappedCommand = command;

while (true) {
  const unwrappedCommand = shellWrappedCommand.replace(
    /^\s*sh\s+-c\s+(['"])(.*?)\1\s*$/i,
    '$2'
  );

  if (unwrappedCommand === shellWrappedCommand) {
    break;
  }

  shellWrappedCommand = unwrappedCommand;
      }
      const commandToCheck =
        why.startsWith('Setting an environment variable')
          ? removeQuotedText(shellWrappedCommand)
          : removeAllQuotedText(shellWrappedCommand);

      if (regex.test(commandToCheck)) {
const suggestion = getWindowsFixSuggestion(
  removeQuotedText(command),
  projectShell
);
const hasUnresolvedShellVariable =
  typeof projectShell === 'string' &&
  /\$\{[^}]+\}/.test(projectShell);

const shellContext = hasUnresolvedShellVariable
  ? `Project .npmrc script-shell contains an unresolved variable reference (${projectShell}); effective shell is unknown. `
  : projectShell
    ? `Project .npmrc script-shell requests ${projectShell}; effective shell is not verified. `
    : '';
        issues.push(
          `Script "${name}": ${why} ` +
          `Command: ${command} ` +
          `Suggested fix: ${suggestion} ` +
          `Shell context: ${shellContext}On Windows, npm scripts normally run through cmd.exe, ` +
          `unless the npm script-shell configuration overrides this default. ` +
          `Launching npm from PowerShell does not automatically make npm scripts run in PowerShell. ` +
          `PowerShell commands should not be pasted directly into an npm script; ` +
          `use an explicit PowerShell invocation or an appropriate portable alternative. ` +
          `The actual configured shell has not been verified. ` +
          `Verification: After reviewing and applying a suitable correction, rerun CloneProof ` +
          `to check whether this specific warning is still detected. ` +
          `Removing the warning does not guarantee successful script execution.`
        );

        break;
      }
    }
  }

  return issues;
}

/**
 * Static checks only: this function reads project files and does not execute them.
 */
export function analyzeProject(projectPath, currentNodeVersion = process.version) {
  const root = path.resolve(projectPath);
  const checks = [];

  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return {
      root,
      projectName: path.basename(root),
      checks: [check('FAIL', 'Project folder exists', `Folder not found: ${root}`)],
      summary: { pass: 0, warn: 0, fail: 1 }
    };
  }
  const packagePath = path.join(root, 'package.json');
  const packageText = readText(packagePath);
  let pkg = null;
  if (packageText === null) {
    checks.push(check('FAIL', 'package.json exists', 'No package.json was found. This starter currently checks JavaScript/Node.js projects.'));
  } else {
    try {
      pkg = JSON.parse(packageText);
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
        checks.push(check('FAIL', 'package.json is valid JSON', 'The file must contain a JSON object.'));
        pkg = null;
      } else {
        checks.push(check('PASS', 'package.json exists and is valid', 'The file was found and parsed successfully.'));
      }
    } catch (error) {
      checks.push(check('FAIL', 'package.json is valid JSON', `Could not parse package.json: ${error.message}`));
    }
  }

  const readmePath = path.join(root, 'README.md');
  const readmeText = readText(readmePath);
  if (readmeText === null) {
    checks.push(check('WARN', 'README.md exists', 'No README.md was found. Add setup steps so another developer knows how to install and run the project.'));
  } else if (readmeText.trim().length === 0) {
    checks.push(check('WARN', 'README.md contains instructions', 'README.md is empty. Add prerequisites, installation steps, and run/test commands.'));
  } else {
    checks.push(check('PASS', 'README.md exists', 'A non-empty README.md was found. This first version does not judge whether every sentence is correct.'));
  }

  if (!pkg) {
    checks.push(check('WARN', 'Remaining checks skipped', 'Fix package.json first; script and dependency checks need a valid package file.'));
    return finish(root, path.basename(root), checks);
  }

  // Check whether common package.json fields have valid structures.
  const invalidMetadataFields = [];

  for (const field of ['scripts', 'dependencies', 'devDependencies', 'optionalDependencies']) {
    if (
      pkg[field] !== undefined &&
      (
        pkg[field] === null ||
        typeof pkg[field] !== 'object' ||
        Array.isArray(pkg[field])
      )
    ) {
      invalidMetadataFields.push(field);
    }
  }

  if (
    pkg.engines !== undefined &&
    (
      pkg.engines === null ||
      typeof pkg.engines !== 'object' ||
      Array.isArray(pkg.engines)
    )
  ) {
    invalidMetadataFields.push('engines');
  }
  if (
    pkg.engines !== undefined &&
    pkg.engines !== null &&
    typeof pkg.engines === 'object' &&
    !Array.isArray(pkg.engines) &&
    pkg.engines.node !== undefined &&
    typeof pkg.engines.node !== 'string'
  ) {
    checks.push(
      check(
        'WARN',
        'package.json Node.js version metadata',
        'The engines.node field should be a string containing a Node.js version range. Correct this value so compatibility can be checked accurately.'
      )
    );
  }

  if (invalidMetadataFields.length > 0) {
    checks.push(
      check(
        'WARN',
        'package.json metadata structures',
        `These fields should contain JSON objects: ${invalidMetadataFields.join(', ')}. Correct their structures to improve setup verification accuracy.`
      )
    );
  }

  // Check whether dependency version values are strings.
  const dependencyFields = [
    'dependencies',
    'devDependencies',
    'optionalDependencies'
  ];

  const invalidDependencyVersions = [];

  for (const field of dependencyFields) {
    const dependencies = pkg[field];

    if (
      dependencies &&
      typeof dependencies === 'object' &&
      !Array.isArray(dependencies)
    ) {
      for (const [name, version] of Object.entries(dependencies)) {
        if (typeof version !== 'string' || version.trim() === '') {
          invalidDependencyVersions.push(`${name} (${field})`);
        }
      }
    }
  }

  if (invalidDependencyVersions.length > 0) {
    checks.push(
      check(
        'WARN',
        'Dependency version values are valid',
        `These dependencies must have string version values: ${invalidDependencyVersions.join(', ')}.`
      )
    );
  }


  // Check that every package script is a string command.
  if (
    pkg.scripts &&
    typeof pkg.scripts === 'object' &&
    !Array.isArray(pkg.scripts)
  ) {
    const invalidScripts = Object.entries(pkg.scripts)
      .filter(([, command]) => typeof command !== 'string')
      .map(([name]) => name);

    if (invalidScripts.length > 0) {
      checks.push(
        check(
          'WARN',
          'Package script values are valid',
          `These script entries must contain string commands: ${invalidScripts.join(', ')}.`
        )
      );
    }
  }

  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  if (Object.keys(scripts).length === 0) {
    checks.push(check('WARN', 'Package scripts are defined', 'No scripts were found in package.json. If this project has run/test steps, define them under "scripts".'));
  } else {
    checks.push(check('PASS', 'Package scripts are defined', `Found scripts: ${Object.keys(scripts).join(', ')}.`));
  }

  if (readmeText !== null && readmeText.trim().length > 0) {
    const documentedScripts = findDocumentedNpmScripts(readmeText);
    const missingScripts = documentedScripts.filter((name) => {
  if (typeof scripts[name] === 'string') return false;

  if (name === 'start' && fs.existsSync(path.join(root, 'server.js'))) {
    return false;
  }

  return true;
});
    if (missingScripts.length > 0) {
      checks.push(check('FAIL', 'README npm commands match package.json', `README.md mentions script(s) not defined in package.json: ${missingScripts.join(', ')}. Update the instructions or add the missing script(s).`));
    } else if (documentedScripts.length > 0) {
      checks.push(check('PASS', 'README npm commands match package.json', `Checked documented script(s): ${documentedScripts.map((s) => `npm run ${s}`).join(', ')}.`));
    } else {
      checks.push(check('WARN', 'README contains runnable npm commands', 'No familiar npm run/test/start commands were detected. Add clear copy-pasteable setup and test commands.'));
    }
  } else {
    checks.push(check('WARN', 'README npm commands match package.json', 'Skipped because README.md is missing or empty.'));
  }
  const missingNodeFiles = findMissingNodeScriptFiles(root, scripts);

checks.push(
  missingNodeFiles.length > 0
    ? check(
        'WARN',
        'Local script files exist',
        `${missingNodeFiles.join(' ')} Confirm the file path, or add the missing file.`
      )
    : check(
        'PASS',
        'Local script files exist',
        'No missing local files were detected in simple Node.js script commands.'
      )
);
  const hasNodeVersion = hasNodeVersionDeclaration(root, pkg);
  checks.push(hasNodeVersion
    ? check('PASS', 'Node.js version is documented', `Found a version declaration${pkg.engines?.node ? `: ${pkg.engines.node}` : ' in .nvmrc or .node-version'}.`)
    : check('WARN', 'Node.js version is documented', 'No engines.node, .nvmrc, or .node-version was found. State which Node.js versions are supported.'));
  const versionDeclarations = [
    {
      source: 'package.json engines.node',
      value: typeof pkg?.engines?.node === 'string'
        ? pkg.engines.node.trim()
        : ''
    },
    {
      source: '.nvmrc',
      value: readText(path.join(root, '.nvmrc'))?.trim() || ''
    },
    {
      source: '.node-version',
      value: readText(path.join(root, '.node-version'))?.trim() || ''
    }
  ].filter((item) => item.value);

  const exactVersions = versionDeclarations
    .map((item) => ({
      ...item,
      normalizedVersion: semver.valid(item.value)
    }))
    .filter((item) => item.normalizedVersion);

  const distinctVersions = [
    ...new Set(exactVersions.map((item) => item.normalizedVersion))
  ];

  if (distinctVersions.length > 1) {
    checks.push(
      check(
        'WARN',
        'Exact Node.js version declarations are consistent',
        `Conflicting exact Node.js versions were found: ${exactVersions
          .map((item) => `${item.source} declares ${item.value}`)
          .join('; ')}. Align these declarations to avoid inconsistent environments.`
      )
    );
  } else {
    checks.push(
      check(
        'PASS',
        'Exact Node.js version declarations are consistent',
        'No conflicting exact Node.js versions were found in the available declarations.'
      )
    );
  }
  const rangeRangeConflicts = [];
  const exactRangeConflicts = [];

  const rangeDeclarations = versionDeclarations
    .filter((item) => !semver.valid(item.value))
    .filter((item) => semver.validRange(item.value));
    const invalidDeclarations = versionDeclarations.filter((item) => {
    const isNvmAlias =
      item.source === '.nvmrc' &&
      /^(?:node|iojs|stable|unstable|lts\/(?:\*|[a-z][a-z0-9-]*))$/i.test(
        item.value
      );

    return (
      !semver.valid(item.value) &&
      !semver.validRange(item.value) &&
      !isNvmAlias
    );
  });

  for (const exact of exactVersions) {
    for (const range of rangeDeclarations) {
      if (!semver.satisfies(exact.normalizedVersion, range.value)) {
        exactRangeConflicts.push(
          `${exact.source} declares ${exact.value}, but ${range.source} declares ${range.value}`
        );
      }
    }
  }

  for (let i = 0; i < rangeDeclarations.length; i++) {
    for (let j = i + 1; j < rangeDeclarations.length; j++) {
      const first = rangeDeclarations[i];
      const second = rangeDeclarations[j];

      if (!semver.intersects(first.value, second.value)) {
        rangeRangeConflicts.push(
          `${first.source} declares ${first.value}, but ${second.source} declares ${second.value}`
        );
      }
    }
  }

  checks.push(
    exactRangeConflicts.length > 0 ||
    rangeRangeConflicts.length > 0 ||
    invalidDeclarations.length > 0
      ? check(
          'WARN',
          'Node.js version declarations are compatible',
          `Conflicting Node.js version declarations were found: ${[
            ...exactRangeConflicts,
            ...rangeRangeConflicts,
            ...invalidDeclarations.map((item) => `${item.source} declares invalid value "${item.value}"`)
          ].join('; ')}. Align these declarations to avoid inconsistent environments.`
        )
      : check(
          'PASS',
          'Node.js version declarations are compatible',
          'No conflicts were found between exact Node.js versions and version ranges.'
        )
  );

  let requiredNodeVersion = null;
  let versionSource = null;

  if (typeof pkg?.engines?.node === 'string' && pkg.engines.node.trim()) {
    requiredNodeVersion = pkg.engines.node.trim();
    versionSource = 'package.json engines.node';
  } else {
    const nvmrcVersion = readText(path.join(root, '.nvmrc'))?.trim();

    if (nvmrcVersion) {
      requiredNodeVersion = nvmrcVersion;
      versionSource = '.nvmrc';
    } else {
      const nodeVersionFile = readText(path.join(root, '.node-version'))?.trim();

      if (nodeVersionFile) {
        requiredNodeVersion = nodeVersionFile;
        versionSource = '.node-version';
      }
    }
  }
  const isNvmAlias =
  versionSource === '.nvmrc' &&
  /^(?:node|iojs|stable|unstable|lts\/(?:\*|[a-z][a-z0-9-]*))$/i.test(
    requiredNodeVersion ?? ''
  );

  if (requiredNodeVersion) {
  const installedNodeVersion = semver.valid(currentNodeVersion);

  if (isNvmAlias) {
    checks.push(
      check(
        'WARN',
        'Node.js version compatibility',
        `The .nvmrc value "${requiredNodeVersion}" is a recognized nvm alias. Its resolved Node.js version depends on the current nvm configuration and cannot be verified.`
      )
    );
  } else if (!semver.validRange(requiredNodeVersion)) {
      checks.push(
        check(
          'WARN',
          'Node.js version compatibility',
          `The declared Node.js version range "${requiredNodeVersion}" in ${versionSource} is invalid or unsupported and could not be checked.`
        )
      );
    } else if (!installedNodeVersion) {
      checks.push(
        check(
          'WARN',
          'Node.js version compatibility',
          `The installed Node.js version "${currentNodeVersion}" could not be interpreted.`
        )
      );
    } else if (semver.satisfies(installedNodeVersion, requiredNodeVersion)) {
      checks.push(
        check(
          'PASS',
          'Node.js version compatibility',
          `Installed Node.js ${installedNodeVersion} satisfies the required range ${requiredNodeVersion} from ${versionSource}.`
        )
      );
    } else {
      checks.push(
        check(
          'FAIL',
          'Node.js version compatibility',
          `Installed Node.js ${installedNodeVersion} does not satisfy the required range ${requiredNodeVersion} from ${versionSource}. Install a compatible Node.js version.`
        )
      );
    }
  }

  const presentLockfiles = LOCKFILES.filter(({ file }) => fs.existsSync(path.join(root, file)));
  const dependencyCount = Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length;
  const declaredManager = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : null;
  if (presentLockfiles.length > 1) {
    checks.push(check('WARN', 'Package manager and lockfile are consistent', `Found multiple lockfiles: ${presentLockfiles.map((f) => f.file).join(', ')}. Keep only the lockfile for the package manager your team uses.`));
  } else if (presentLockfiles.length === 1 && declaredManager && presentLockfiles[0].manager !== declaredManager) {
    checks.push(check('FAIL', 'Package manager and lockfile are consistent', `package.json declares "${declaredManager}", but the lockfile belongs to "${presentLockfiles[0].manager}". Align them.`));
  } else if (presentLockfiles.length === 1) {
    checks.push(check('PASS', 'Package manager and lockfile are consistent', `Found ${presentLockfiles[0].file}${declaredManager ? ` and packageManager=${declaredManager}` : ''}.`));
  } else if (dependencyCount > 0) {
    checks.push(check('WARN', 'Dependency lockfile exists', `Found ${dependencyCount} direct dependency declaration(s) but no common lockfile. A committed lockfile helps make clean installs repeatable.`));
  } else {
    checks.push(check('PASS', 'Dependency lockfile check', 'No dependencies are declared and no lockfile is required for this simple project.'));
  }
    // M2: Validate npm lockfile JSON without executing project code.
  const npmLockfilePath = path.join(root, 'package-lock.json');

  if (fs.existsSync(npmLockfilePath)) {
    const npmLockfileText = readText(npmLockfilePath);

    if (npmLockfileText === null) {
      checks.push(
        check(
          'WARN',
          'npm lockfile integrity',
          'Could not read package-lock.json. Verify its permissions and accessibility.'
        )
      );
    } else {
      try {
        const npmLockfile = JSON.parse(npmLockfileText);

        if (
          npmLockfile === null ||
          typeof npmLockfile !== 'object' ||
          Array.isArray(npmLockfile)
        ) {
          checks.push(
            check(
              'FAIL',
              'npm lockfile integrity',
              'package-lock.json must contain a JSON object.'
            )
          );
        } else {
          checks.push(
            check(
              'PASS',
              'npm lockfile JSON validity',
              'package-lock.json contains valid JSON. Dependency synchronization has not yet been verified.'
            )
          );
                    // M2: Compare direct dependency declarations in modern npm lockfiles.
          const lockfileRoot = npmLockfile.packages?.[''];

          if (
            (npmLockfile.lockfileVersion === 2 ||
              npmLockfile.lockfileVersion === 3) &&
            lockfileRoot &&
            typeof lockfileRoot === 'object' &&
            !Array.isArray(lockfileRoot)
          ) {
            const dependencyFields = [
              'dependencies',
              'devDependencies',
              'optionalDependencies'
            ];

            const mismatches = [];

            for (const field of dependencyFields) {
              const packageDependencies =
                pkg[field] &&
                typeof pkg[field] === 'object' &&
                !Array.isArray(pkg[field])
                  ? pkg[field]
                  : {};

              const lockedDependencies =
                lockfileRoot[field] &&
                typeof lockfileRoot[field] === 'object' &&
                !Array.isArray(lockfileRoot[field])
                  ? lockfileRoot[field]
                  : {};

              const dependencyNames = new Set([
                ...Object.keys(packageDependencies),
                ...Object.keys(lockedDependencies)
              ]);

              for (const name of dependencyNames) {
                const declaredVersion = packageDependencies[name];
                const lockedVersion = lockedDependencies[name];

                if (declaredVersion !== lockedVersion) {
                  mismatches.push(
                    `${field}.${name}: package.json=${JSON.stringify(declaredVersion ?? null)}, ` +
                    `package-lock.json=${JSON.stringify(lockedVersion ?? null)}`
                  );
                }
              }
            }

            if (mismatches.length > 0) {
              checks.push(
                check(
                  'FAIL',
                  'npm lockfile dependency synchronization',
                  `Found ${mismatches.length} direct dependency declaration mismatch(es): ` +
                  mismatches.join('; ') +
                  '. Review the changes and update the lockfile using the appropriate npm workflow.'
                )
              );
            } else {
              checks.push(
                check(
                  'PASS',
                  'npm lockfile dependency synchronization',
                  'Direct dependency declarations match between package.json and package-lock.json. ' +
                  'Resolved dependency integrity and npm ci success have not been verified.'
                )
              );
            }
                        // M2: Check direct registry dependency package entries.
            const missingPackageEntries = [];

            for (const field of dependencyFields) {
              const declared =
                pkg[field] &&
                typeof pkg[field] === 'object' &&
                !Array.isArray(pkg[field])
                  ? pkg[field]
                  : {};

              for (const [name, spec] of Object.entries(declared)) {
                // Only check ordinary registry semver specifications.
                // Other forms need separate handling.
                if (
                  typeof spec !== 'string' ||
                  !semver.validRange(spec)
                ) {
                  continue;
                }

                const expectedPath = `node_modules/${name}`;

                if (
                  !npmLockfile.packages ||
                  !Object.hasOwn(npmLockfile.packages, expectedPath)
                ) {
                  missingPackageEntries.push(expectedPath);
                }
              }
            }

            if (missingPackageEntries.length > 0) {
              checks.push(
                check(
                  'WARN',
                  'npm lockfile package entries',
                  `Missing expected lockfile package entries: ` +
                  missingPackageEntries.join(', ') +
                  '. Review the lockfile before relying on npm ci. ' +
                  'This check does not validate the complete dependency tree.'
                )
              );
            } else {
              checks.push(
                check(
                  'PASS',
                  'npm lockfile package entries',
                  'No expected direct registry dependency package entries are missing. ' +
                  'Resolved versions, integrity hashes, and npm ci success have not been verified.'
                )
              );
            }
          } else {
            checks.push(
              check(
                'WARN',
                'npm lockfile dependency synchronization',
                'Could not compare root dependency declarations using the supported npm lockfile v2/v3 format. ' +
                'Review the lockfile format and verify compatibility separately.'
              )
            );
          }
        }
      } catch (error) {
        checks.push(
          check(
            'FAIL',
            'npm lockfile integrity',
            'package-lock.json contains invalid JSON. Regenerate or repair the lockfile using the appropriate npm workflow.'
          )
        );
      }
    }
  }

  // Check whether declared dependencies are installed.
  const declaredDependencies = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
    ...pkg.optionalDependencies
  };

  const missingDependencies = Object.keys(declaredDependencies).filter(
    (name) => !fs.existsSync(path.join(root, 'node_modules', name))
  );

  if (Object.keys(declaredDependencies).length === 0) {
    checks.push(
      check(
        'PASS',
        'Declared dependencies are installed',
        'No direct dependencies are declared in package.json.'
      )
    );
  } else if (missingDependencies.length > 0) {
    checks.push(
      check(
        'WARN',
        'Declared dependencies are installed',
        `Could not find these declared packages in node_modules: ${missingDependencies.join(', ')}. Run npm install and check again.`
      )
    );
  } else {
    checks.push(
      check(
        'PASS',
        'Declared dependencies are installed',
        `Found all ${Object.keys(declaredDependencies).length} declared dependencies in node_modules.`
      )
    );
  }


  const projectShell = getProjectNpmScriptShell(root);
  const windowsIssues = findPotentialWindowsScriptIssues(
    scripts,
    projectShell
  );

  if (windowsIssues.length > 0) {
    checks.push(
      check(
        'WARN',
        'Scripts reviewed for common Windows shell issues',
        `${windowsIssues.join(' ')} These are heuristics; review the command before changing it.`,
        {
          evidence: {
            file: 'package.json',
            scripts: Object.fromEntries(
              Object.entries(scripts).filter(
                ([, command]) => typeof command === 'string'
              )
            ),
            configuredScriptShell: projectShell
          },
          recommendation:
            'Review the flagged npm scripts and their Windows shell compatibility. ' +
            'Prefer portable Node.js alternatives where appropriate.'
        }
      )
    );
  } else {
    checks.push(
      check(
        'PASS',
        'Scripts reviewed for common Windows shell issues',
        'No common Unix-only command patterns were detected. This does not prove every script will work on Windows.'
      )
    );
  }
  return finish(root, pkg.name || path.basename(root), checks);
}

function finish(root, projectName, checks) {
  const summary = {
    pass: checks.filter((item) => item.status === 'PASS').length,
    warn: checks.filter((item) => item.status === 'WARN').length,
    fail: checks.filter((item) => item.status === 'FAIL').length
  };
  return { root, projectName, checks, summary };
}
export function formatJsonReport(result) {
  return JSON.stringify(
    {
      schemaVersion: '1.0.0',
      tool: 'CloneProof',
      generatedAt: new Date().toISOString(),
      project: {
        name: result.projectName,
        root: result.root
      },
      summary: result.summary,
      findings: result.checks
    },
    null,
    2
  ) + '\n';
}
export function formatMarkdownReport(result) {
const projectName = result.projectName || 'Unnamed Project';

  const lines = [
    '# CloneProof Setup Verification Report',
    '',
    `## Project: ${projectName}`,
    '',
    `- **Project folder:** \`${result.root}\``,
    `- **Generated:** ${new Date().toISOString()}`,
    '',
    '## Verification Summary',
    '',
    `- **PASS:** ${result.summary.pass}`,
    `- **WARN:** ${result.summary.warn}`,
    `- **FAIL:** ${result.summary.fail}`,
    '',
    '> CloneProof performs static checks only by default. It does not install packages or execute project code during static analysis. A PASS does not guarantee that the entire project works on every Windows machine.',
    '',
    '## Detailed Findings',
    '',
    '| Status | Check | Finding |',
    '|---|---|---|'
  ];

  for (const item of result.checks) {
    const title = item.title.replaceAll('|', '\\|');
    const detail = item.detail
      .replaceAll('|', '\\|')
      .replaceAll('\n', ' ');

    lines.push(`| **${item.status}** | ${title} | ${detail} |`);
  }

  const executionCheck = result.checks.find(
    (item) => item.title === 'Test script executes successfully'
  );

  if (
    executionCheck &&
    executionCheck.status === 'FAIL' &&
    executionCheck.explanation
  ) {
    lines.push(
      '',
      '## Execution Explanation',
      '',
      executionCheck.explanation,
      ''
    );
  }

  const nextSteps = [];

if (result.summary.fail > 0) {
  nextSteps.push('Fix the FAIL findings before relying on the project.');
}

if (result.summary.warn > 0) {
  nextSteps.push('Review each WARN finding and decide whether it applies.');
}

if (result.summary.fail === 0 && result.summary.warn === 0) {
  nextSteps.push('No issues were detected by the current checks.');
  nextSteps.push(
    'This does not guarantee full Windows compatibility. Manually test the application.'
  );
} else {
  nextSteps.push(
    'Inspect test errors and verify dependencies and configuration where relevant.'
  );
  nextSteps.push(
    'Test in a clean Windows environment before claiming Windows compatibility.'
  );
}

lines.push('', '## Recommended Next Steps', '');

nextSteps.forEach((step, index) => {
  lines.push(`${index + 1}. ${step}`);
});

lines.push('');
  return lines.join('\n');
}





