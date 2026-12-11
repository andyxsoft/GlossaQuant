import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

export async function awaitWorkbenchUpdate() {
  const gate = process.env.WORKBENCH_UPDATE_GATE;
  if (!gate) return;
  const pid = Number(process.env.WORKBENCH_UPDATE_PARENT_PID);
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('升级进程参数无效。');
  await writeFile(gate, '');
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === 'ESRCH') return;
      throw error;
    }
    await sleep(200);
  }
  throw new Error('工作台未能退出，已有安装已保留。');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await awaitWorkbenchUpdate();
}
