const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

puppeteer.use(StealthPlugin());

function getExecutablePath() {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch (_) {}
  }
  return undefined;
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function debugScreenshot(page, name) {
  try {
    const dir = path.join(__dirname, 'debug');
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, `${Date.now()}-${name}.png`), fullPage: true });
  } catch (_) {}
}

async function clickFirst(page, selectors) {
  for (const selector of selectors) {
    try {
      await page.waitForSelector(selector, { visible: true, timeout: 5000 });
      await page.click(selector);
      return selector;
    } catch (_) {}
  }
  throw new Error(`Nenhum seletor encontrado para clique: ${selectors.join(', ')}`);
}

async function typeFirst(page, selectors, text) {
  for (const selector of selectors) {
    try {
      await page.waitForSelector(selector, { visible: true, timeout: 5000 });
      await page.click(selector, { clickCount: 3 });
      await page.type(selector, text, { delay: 15 });
      return selector;
    } catch (_) {}
  }
  throw new Error(`Nenhum seletor encontrado para digitar: ${selectors.join(', ')}`);
}

async function checkCloudflare(page) {
  const text = await page.evaluate(() => document.body.innerText || '').catch(() => '');
  const title = await page.title().catch(() => '');
  if (/just a moment|checking your browser|verifica|seguran|cloudflare/i.test(`${title}\n${text}`)) {
    await debugScreenshot(page, 'cloudflare');
    throw new Error('Cloudflare/verificação de segurança bloqueou a automação do fórum.');
  }
}

async function postReport({ categoryUrl, title, content, tags = [], attachments = [] }) {
  const executablePath = getExecutablePath();
  console.log('[Puppeteer] Chrome usado:', executablePath || 'padrão do Puppeteer');
  console.log('[Puppeteer] DBUS_SESSION_BUS_ADDRESS:', process.env.DBUS_SESSION_BUS_ADDRESS || 'não definido');

  if (!process.env.FORUM_USERNAME || !process.env.FORUM_PASSWORD) {
    throw new Error('FORUM_USERNAME ou FORUM_PASSWORD não definidos nas variáveis do Railway.');
  }

  const browser = await puppeteer.launch({
    headless: true,
    executablePath,
    protocolTimeout: 120000,
    timeout: 120000,
    dumpio: false,
    ignoreHTTPSErrors: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-software-rasterizer',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-default-apps',
      '--disable-sync',
      '--disable-translate',
      '--disable-notifications',
      '--disable-popup-blocking',
      '--disable-crash-reporter',
      '--disable-in-process-stack-traces',
      '--disable-features=TranslateUI,MediaRouter,OptimizationHints,AutofillServerCommunication',
      '--disable-component-update',
      '--disable-domain-reliability',
      '--disable-client-side-phishing-detection',
      '--metrics-recording-only',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--no-zygote',
      '--proxy-server=direct://',
      '--proxy-bypass-list=*',
      '--password-store=basic',
      '--use-mock-keychain',
      `--user-data-dir=/tmp/chrome-profile-${Date.now()}`,
    ],
  });

  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(60000);
    page.setDefaultNavigationTimeout(120000);

    await page.setViewport({ width: 1366, height: 768 });
    await page.setUserAgent(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'
    );

    await page.goto('https://forum.mush.com.br/login', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await sleep(5000);
    await checkCloudflare(page);

    await typeFirst(page, [
      'input[name="username"]',
      'input[name="email"]',
      'input[type="text"]',
      'input[placeholder*="usuário" i]',
      'input[placeholder*="email" i]',
    ], process.env.FORUM_USERNAME);

    await typeFirst(page, [
      'input[name="password"]',
      'input[type="password"]',
      'input[placeholder*="senha" i]',
    ], process.env.FORUM_PASSWORD);

    await Promise.all([
      clickFirst(page, [
        'button[type="submit"]',
        'button.btn-primary',
        'button[component="login/login"]',
      ]).catch(async () => page.keyboard.press('Enter')),
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 120000 }).catch(() => null),
    ]);

    await sleep(5000);
    await checkCloudflare(page);

    await page.goto(categoryUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await sleep(5000);
    await checkCloudflare(page);

    await clickFirst(page, [
      'button[component="header/newtopic"]',
      'a[href*="composer"]',
      'button[title*="Tópico" i]',
      'button[aria-label*="Tópico" i]',
      'a[component="category/post"]',
    ]);

    await sleep(3000);

    await typeFirst(page, [
      'input[name="title"]',
      'input[placeholder*="título" i]',
      'input[component="composer/title"]',
      '.composer input[type="text"]',
    ], title);

    await typeFirst(page, [
      'textarea[name="content"]',
      'textarea[component="composer/textarea"]',
      '.composer textarea',
      'textarea',
    ], content);

    for (const filePath of attachments) {
      if (!fs.existsSync(filePath)) continue;
      const uploadButton = await page.$('button[data-action="upload"], button[component="composer/upload"]');
      if (!uploadButton) continue;
      const [fileChooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 30000 }),
        uploadButton.click(),
      ]);
      await fileChooser.accept([filePath]);
      await sleep(6000);
    }

    await Promise.all([
      clickFirst(page, [
        'button[class*="publish"]',
        'button[component="composer/submit"]',
        'button[type="submit"]',
      ]),
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 120000 }).catch(() => null),
    ]);

    await sleep(5000);

    const url = page.url();
    if (url.includes('/login')) {
      await debugScreenshot(page, 'login-falhou');
      throw new Error('Login no fórum não foi concluído. Verifique FORUM_USERNAME/FORUM_PASSWORD.');
    }

    return url;
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { postReport };
