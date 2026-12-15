import { link, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skills = {
  'quant-project': ['SKILL.md'],
  'quant-data': ['SKILL.md'],
  'quant-factor-research': ['SKILL.md'],
  'quant-research-planning': ['SKILL.md'],
  'quant-research-report': ['SKILL.md'],
  'quant-workbench': ['references/charts.md', 'references/watchlist.md', 'references/backtests.md', 'references/tools.md', 'references/mcp.md', 'SKILL.md'],
  'pine-script-authoring': ['references/pine.md', 'SKILL.md'],
  'quant-backtest-run': ['references/experiments.md', 'SKILL.md'],
  'quant-backtest-audit': ['references/verification.md', 'SKILL.md'],
};
const skillFolders = new Map([['codex', '.agents'], ['claude', '.claude'], ['qoder', '.qoder']]);
const bundledSkills = fileURLToPath(new URL('../agent/skills/', import.meta.url));
const docsIndex = fileURLToPath(new URL('../docs/README.md', import.meta.url));

const quote = (arg) => `'${arg.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''")}'`;

async function metadata(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export async function getInstallation(executable) {
  if (!executable) return null;
  const index = await metadata(docsIndex);
  return { executable, docs_directory: index?.isFile() ? dirname(docsIndex) : null, upgrade_cli: true };
}

async function ensureDirectory(path) {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return (await metadata(path))?.isDirectory();
}

async function fileStatus(path, bytes) {
  const info = await metadata(path);
  if (!info) return 'missing';
  return info.isFile() && bytes.equals(await readFile(path)) ? 'current' : 'conflict';
}

async function installSkill(directory, temporary, name, files) {
  const target = join(directory, name);
  if (!await ensureDirectory(target)) return { status: 'conflict', path: target };

  // Check every existing member before filling in any missing members of the bundle.
  const missing = [];
  for (const { relative, bytes } of files) {
    const destination = join(target, relative);
    const parent = dirname(destination);
    const parentInfo = await metadata(parent);
    if (parentInfo && !parentInfo.isDirectory()) return { status: 'conflict', path: parent };
    const status = await fileStatus(destination, bytes);
    if (status === 'conflict') return { status, path: destination };
    if (status === 'missing') missing.push({ destination, bytes });
  }
  for (const [index, { destination, bytes }] of missing.entries()) {
    const parent = dirname(destination);
    if (!await ensureDirectory(parent)) return { status: 'conflict', path: parent };
    const source = join(temporary, `${name}-${index}`);
    await writeFile(source, bytes, { mode: 0o644, flag: 'wx' });
    try {
      await link(source, destination);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (await fileStatus(destination, bytes) !== 'current') return { status: 'conflict', path: destination };
    }
  }
  return { status: missing.length ? 'installed' : 'current', path: join(target, 'SKILL.md') };
}

export async function setupAgent(home, host, executable, workspace) {
  const folder = skillFolders.get(host);
  if (!folder || !executable) throw new Error('用法：--agent-setup codex|claude|qoder');
  const source = await Promise.all(Object.entries(skills).map(async ([name, paths]) => ({
    name,
    files: await Promise.all(paths.map(async (relative) => ({
      relative, bytes: await readFile(join(bundledSkills, name, relative)),
    }))),
  })));
  const directory = join(home, folder, 'skills');
  await mkdir(directory, { recursive: true });
  const temporary = await mkdtemp(join(directory, '.workbench-'));
  const labels = { installed: '已安装', current: '已是当前版本', conflict: '内容冲突，已保留现有文件' };
  let conflict = false;
  try {
    for (const { name, files } of source) {
      const { status, path } = await installSkill(directory, temporary, name, files);
      console.log(`${labels[status]}  ${path}`);
      conflict ||= status === 'conflict';
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  const registration = host === 'claude' ? 'claude mcp add --transport stdio --scope user quant_workbench'
    : host === 'qoder' ? 'qoder mcp add -s user quant_workbench' : 'codex mcp add quant_workbench';
  const args = ['--research-mcp'];
  let terminalArguments = args[0];
  if (workspace) {
    args.push('--data-dir', workspace);
    terminalArguments += ` --data-dir ${quote(workspace)}`;
  }
  const { docs_directory: docsDirectory } = await getInstallation(executable);
  if (docsDirectory) console.log(`\n工作台文档  ${docsDirectory}`);
  console.log(`\n首次接入时运行下面的命令，或在客户端的 MCP 设置中填写随后给出的 STDIO 配置。已有同名连接时，先核对它指向的工作台和工作区。\n${registration} -- ${quote(executable)} ${terminalArguments}`);
  console.log(JSON.stringify({ command: executable, args }, null, 2));
  return conflict ? 2 : 0;
}
