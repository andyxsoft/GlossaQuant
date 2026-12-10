import { link, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skills = ['quant-workbench', 'pine-script-authoring', 'quant-backtest-run', 'quant-backtest-audit'];
const skillFolders = new Map([['codex', '.agents'], ['qoder', '.qoder']]);
const bundledSkills = fileURLToPath(new URL('../agent/skills/', import.meta.url));

const quote = (arg) => `'${arg.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''")}'`;

async function installSkill(directory, temporary, name, bytes) {
  const target = join(directory, name);
  await mkdir(target, { mode: 0o700, recursive: true });
  if (!(await lstat(target)).isDirectory()) return 'conflict';
  const destination = join(target, 'SKILL.md');
  const source = join(temporary, name);
  await writeFile(source, bytes, { mode: 0o644 });
  try {
    await link(source, destination);
    return 'installed';
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!(await lstat(destination)).isFile()) return 'conflict';
    return bytes.equals(await readFile(destination)) ? 'current' : 'conflict';
  }
}

export async function setupAgent(home, host, executable, workspace) {
  const folder = skillFolders.get(host);
  if (!folder || !executable) throw new Error('用法：--agent-setup codex|qoder');
  const source = await Promise.all(skills.map((name) => readFile(join(bundledSkills, name, 'SKILL.md'))));
  const directory = join(home, folder, 'skills');
  await mkdir(directory, { recursive: true });
  const temporary = await mkdtemp(join(directory, '.workbench-'));
  const labels = { installed: '已安装', current: '已是当前版本', conflict: '内容冲突，已保留现有文件' };
  let conflict = false;
  try {
    for (const [index, name] of skills.entries()) {
      const status = await installSkill(directory, temporary, name, source[index]);
      console.log(`${labels[status]}  ${join(directory, name, 'SKILL.md')}`);
      conflict ||= status === 'conflict';
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  const registration = host === 'qoder' ? 'qoder mcp add -s user quant_workbench' : 'codex mcp add quant_workbench';
  const args = ['--research-mcp'];
  let terminalArguments = args[0];
  if (workspace) {
    args.push('--data-dir', workspace);
    terminalArguments += ` --data-dir ${quote(workspace)}`;
  }
  console.log(`\n首次接入时运行下面的命令，或在客户端的 MCP 设置中填写随后给出的 STDIO 配置。已有同名连接时，先核对它指向的工作台和工作区。\n${registration} -- ${quote(executable)} ${terminalArguments}`);
  console.log(JSON.stringify({ command: executable, args }, null, 2));
  return conflict ? 2 : 0;
}
