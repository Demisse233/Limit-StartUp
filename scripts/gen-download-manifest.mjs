#!/usr/bin/env node
// 生成静态下载清单，供官网和下载 API 共用。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchReleaseSources, releaseManifest } from '../limitrss/src/downloads.mjs';

const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const ROOT = rootArg >= 0 ? resolve(argv[rootArg + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '../limitrss');
const OUT = resolve(ROOT, 'data/downloads.json');

async function main() {
  if (argv.includes('--offline')) {
    if (!existsSync(OUT)) throw new Error('清单不存在，--offline 无法生成');
    console.log('· 已指定 --offline，保留现有清单');
    return;
  }

  const repoArg = argv.indexOf('--repo');
  const [github, cnb] = await fetchReleaseSources(repoArg >= 0 ? argv[repoArg + 1] : undefined);
  if (github.status === 'rejected' && cnb.status === 'rejected') {
    if (!existsSync(OUT)) throw new Error('两处下载源均不可用，且没有已有清单');
    console.warn('两个下载源均暂不可用，保留已有清单');
    return;
  }
  const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : undefined;
  const out = releaseManifest(github.value, new Date(), cnb.value ?? null, previous);
  if (!Object.keys(out.versions).length) throw new Error('没有查到已发布的安装包');
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`✓ 已写入下载清单，包含 ${Object.keys(out.versions).length} 个可用版本（GitHub ${github.status}、CNB ${cnb.status}）`);
}

main().catch(error => {
  console.error('✗ 生成清单失败', error.message);
  process.exitCode = 1;
});
