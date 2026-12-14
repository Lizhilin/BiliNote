const { spawn } = require('child_process');
const path = require('path');

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
};

const SERVER = 'root@10.3.104.112';
const REMOTE_DIR = '/docker-run-config/BiliNote';
const CF_DOMAIN = 'https://note.lzl61219.eu.org';

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    log(`> ${cmd} ${args.join(' ')}`, 'cyan');
    const proc = spawn(cmd, args, { cwd: cwd || __dirname, shell: true, stdio: 'inherit' });
    proc.on('close', code => code === 0 ? resolve() : reject(new Error(`退出码: ${code}`)));
    proc.on('error', err => reject(err));
  });
}

function ssh(command) {
  return run('ssh', [SERVER, `"${command}"`]);
}

function runCapture(cmd, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd: __dirname, shell: true });
    let out = '', err = '';
    proc.stdout.on('data', c => out += c);
    proc.stderr.on('data', c => err += c);
    proc.on('close', code => code === 0 ? resolve(out) : reject(new Error(err.trim() || `退出码: ${code}`)));
    proc.on('error', reject);
  });
}

function parseImageSizeMB(size) {
  const m = /^([\d.]+)\s*(GB|MB|kB|B)$/i.exec(String(size).trim());
  if (!m) return null;
  const v = parseFloat(m[1]);
  switch (m[2].toUpperCase()) {
    case 'GB': return v * 1024;
    case 'MB': return v;
    case 'KB': return v / 1024;
    default: return v / 1024 / 1024;
  }
}

async function checkImageSize() {
  try {
    const size = (await runCapture('ssh', [SERVER, `"docker images --format '{{.Size}}' bilinote-backend:latest"`])).trim();
    const mb = parseImageSizeMB(size);
    if (mb === null) {
      log(`  镜像体积: ${size}（无法解析，跳过阈值检查）`, 'yellow');
    } else if (mb > 1536) {
      log(`  ⚠ 镜像体积 ${size}，超过 1.5GB 阈值，检查 .dockerignore 与构建上下文是否混入运行数据`, 'yellow');
    } else {
      log(`  镜像体积: ${size}`, 'green');
    }
  } catch (err) {
    log(`  镜像体积检查失败: ${err.message}`, 'yellow');
  }
}

function packFrontend() {
  const frontendDir = path.join(__dirname, 'BillNote_frontend');
  return run('tar', [
    'czf', '/tmp/frontend-src.tar.gz',
    '-C', frontendDir,
    'src', 'package.json', 'pnpm-lock.yaml', 'vite.config.ts', 'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', 'index.html', '.env', 'Dockerfile.base', 'deploy/default.conf'
  ]);
}

async function deployFrontend(isFull) {
  log('--- 前端：打包源码 ---', 'blue');
  await packFrontend();

  log('--- 前端：上传到服务器 ---', 'blue');
  await run('scp', ['/tmp/frontend-src.tar.gz', `${SERVER}:/tmp/`]);

  const remoteCmds = [
    `cd ${REMOTE_DIR}`,
  ];

  if (isFull) {
    log('--- 前端：全量构建（重建 base） ---', 'blue');
    remoteCmds.push(
      'tar xzf /tmp/frontend-src.tar.gz -C BillNote_frontend/',
      `docker build -f ${REMOTE_DIR}/BillNote_frontend/Dockerfile.base -t bilinote-frontend-base BillNote_frontend/`,
    );
  } else {
    remoteCmds.push('tar xzf /tmp/frontend-src.tar.gz -C BillNote_frontend/');
  }

  remoteCmds.push(
    'rm /tmp/frontend-src.tar.gz',
    'docker-compose build frontend',
    'docker-compose up -d frontend',
  );

  log('--- 前端：远程构建 ---', 'blue');
  await ssh(remoteCmds.join(' && '));
}

async function deployBackend(isFull) {
  const backendDir = path.join(__dirname, 'backend');
  // scp 走正斜杠，避免 Windows 反斜杠在 shell 下的转义问题
  const dockerignore = path.join(__dirname, '.dockerignore').replace(/\\/g, '/');

  if (isFull) {
    log('--- 后端：全量构建（同步源码与依赖清单 + 重建 base） ---', 'blue');
    // 不用 scp -r：Windows 下路径转义会导致命令成功但文件没传
    await run('tar', ['czf', '/tmp/backend-src.tar.gz', '-C', backendDir,
      'app', 'requirements.txt', 'Dockerfile.base', 'fix_execstack.py',
      'main.py', 'ffmpeg_helper.py', 'events', 'fonts']);
    await run('scp', ['/tmp/backend-src.tar.gz', `${SERVER}:/tmp/`]);
    await run('scp', [dockerignore, `${SERVER}:${REMOTE_DIR}/.dockerignore`]);
    await ssh(`tar xzf /tmp/backend-src.tar.gz -C ${REMOTE_DIR}/backend/ && rm /tmp/backend-src.tar.gz`);
    await ssh(`cd ${REMOTE_DIR} && docker build -f ${REMOTE_DIR}/backend/Dockerfile.base -t bilinote-backend-base backend/ && docker-compose build backend && docker-compose up -d backend`);
  } else {
    log('--- 后端：同步 app 代码 ---', 'blue');
    const backendAppDir = path.join(__dirname, 'backend', 'app');
    await run('tar', ['czf', '/tmp/backend-app.tar.gz', '-C', backendAppDir, '.']);
    await run('scp', ['/tmp/backend-app.tar.gz', `${SERVER}:/tmp/`]);
    await ssh(`tar xzf /tmp/backend-app.tar.gz -C ${REMOTE_DIR}/backend/app/ && rm /tmp/backend-app.tar.gz`);

    // 根目录级后端文件单独打包：不要 tar 整个 backend/，否则会造出 backend/backend 嵌套副本
    log('--- 后端：同步入口文件与资源 ---', 'blue');
    await run('tar', ['czf', '/tmp/backend-root.tar.gz', '-C', backendDir,
      'main.py', 'ffmpeg_helper.py', 'events', 'fonts']);
    await run('scp', ['/tmp/backend-root.tar.gz', `${SERVER}:/tmp/`]);
    await run('scp', [dockerignore, `${SERVER}:${REMOTE_DIR}/.dockerignore`]);
    await ssh(`tar xzf /tmp/backend-root.tar.gz -C ${REMOTE_DIR}/backend/ && rm /tmp/backend-root.tar.gz`);

    log('--- 后端：远程构建 ---', 'blue');
    await ssh(`cd ${REMOTE_DIR} && docker-compose build backend && docker-compose up -d backend`);
  }
}

function warmupCache() {
  try {
    const child = spawn('ssh', [SERVER, `docker exec bilinote-frontend sh -c 'ls /usr/share/nginx/html/assets/*.js /usr/share/nginx/html/assets/*.css' 2>/dev/null`]);
    let data = '';
    child.stdout.on('data', chunk => data += chunk);
    child.on('close', code => {
      if (code !== 0 || !data.trim()) { log('  预热 CDN 缓存: 无资源需预热', 'yellow'); return; }
      const urls = data.trim().split('\n').filter(Boolean).map(f => '/assets/' + path.basename(f.trim()));
      log(`  预热 CDN 缓存: ${urls.length} 个资源已在后台触发（不影响构建完成）`, 'cyan');
      const cmds = urls.map(url => `curl -s -o /dev/null -w '%{http_code}' --max-time 120 '${CF_DOMAIN}${url}'`);
      const proc = spawn('ssh', [SERVER, `"${cmds.join(' && ')}"`], { shell: true, stdio: 'ignore' });
      proc.unref();
    });
  } catch (err) {
    log(`  预热 CDN 缓存: ${err.message}`, 'yellow');
  }
}

async function main() {
  const raw = process.argv.slice(2);
  const isFull = raw.includes('full');
  const set = new Set(raw);
  const doFrontend = set.has('frontend');
  const doBackend = set.has('backend');
  const both = !doFrontend && !doBackend;

  const parts = [];
  if (both || doFrontend) parts.push('前端');
  if (both || doBackend) parts.push('后端');

  log('============================================', 'yellow');
  log(`         BiliNote 远程构建`, 'yellow');
  log(`         模式: ${isFull ? '全量构建' : '基于 base 构建'}`, 'yellow');
  log(`         目标: ${parts.join(' + ')}`, 'yellow');
  log(`         服务器: ${SERVER}`, 'yellow');
  log('============================================', 'yellow');

  try {
    if (both || doFrontend) {
      await deployFrontend(isFull);
      warmupCache();
    }
    if (both || doBackend) {
      await deployBackend(isFull);
      await checkImageSize();
    }

    // 清理悬空镜像 + 构建缓存（不影响正在运行的容器）
    log('--- 清理悬空镜像 + 构建缓存 ---', 'yellow');
    await ssh(`cd ${REMOTE_DIR} && docker image prune -f && docker builder prune -f`);

    log('', 'reset');
    log('============================================', 'green');
    log(`     构建完成，${parts.join(' + ')} 已更新`, 'green');
    log('============================================', 'green');
  } catch (err) {
    log(`\n构建失败: ${err.message}`, 'red');
    process.exit(1);
  }
}

main();
