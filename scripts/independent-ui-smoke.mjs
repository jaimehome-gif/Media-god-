import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const base=process.env.STAGING_URL || 'https://media-god-independent-web-production.up.railway.app';
const chrome=process.env.CHROME_BIN || '/usr/bin/google-chrome';
const browser=await puppeteer.launch({
  executablePath:chrome,
  headless:true,
  args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage']
});
const page=await browser.newPage();
await page.setViewport({width:390,height:844,deviceScaleFactor:1,isMobile:true,hasTouch:true});
const uncaught=[];
page.on('pageerror',e=>uncaught.push(e.message));
// Sign-in choices follow the live identity service. A visible but disabled
// provider must not satisfy this smoke test.
async function checkSocialChoices() {
  const expected = await page.evaluate(async () => {
    const response = await fetch("https://media-god-identity-api-production.up.railway.app/auth/providers", {
      credentials: "omit", cache: "no-store",
    });
    if (!response.ok) throw new Error("Unable to verify provider availability");
    const { providers } = await response.json();
    return providers.filter(provider => provider.configured === true).map(provider => provider.id).sort();
  });
  assert.ok(expected.includes("google"), "Google sign-in must be configured");
  await page.waitForFunction(() => [...document.querySelectorAll("button")]
    .some(button => !button.disabled && button.textContent.includes("Continue with Google")), {timeout: 20000});
  const enabled = await page.evaluate(() => [...document.querySelectorAll("button")]
    .filter(button => !button.disabled && /^Continue with (Google|Microsoft|Facebook|Apple)$/.test(button.textContent.trim()))
    .map(button => button.textContent.trim().slice("Continue with ".length).toLowerCase()).sort());
  assert.deepEqual(enabled, expected, "Every configured sign-in method must work as a selectable button");
}

async function visit(path,expected) {
  const url=new URL(path,base);
  const result=await page.goto(url.toString(),{waitUntil:'domcontentloaded',timeout:25000});
  assert.equal(result.status(),200,path+' must serve HTTP 200');
  await page.waitForFunction(
    (value)=>document.body?.innerText?.includes(value),
    {timeout:25000},
    expected
  );
  assert.equal(uncaught.length,0,'No runtime exceptions during '+path+': '+uncaught.join('; '));
  console.log('ok',path,expected);
}
try {
  await visit('/login','Welcome back');
  await page.waitForSelector('input[type="password"]', {timeout:15000});
  // The separate original-account recovery form has its own password input.
  const loginFields = await page.evaluate(() => {
    const form = document.querySelector('input#password[name="password"][type="password"]')?.form;
    return form?.querySelectorAll('input[type="password"]').length;
  });
  assert.equal(loginFields,1,'the main login form has one password field');
  await checkSocialChoices();
  const browse=await page.evaluate(()=>document.body.innerText);
  assert.match(browse,/\b(?:Browse without signing in|Skip for now)\b/, 'Guest skip option preserved');
  await visit('/register','Create your account');
  await page.waitForSelector('input[type="password"]', {timeout:15000});
  assert.equal(await page.evaluate(()=>document.querySelectorAll('input[type="password"]').length),2,'registration has confirm password');
  await checkSocialChoices();
  await visit('/auth/callback','Social login was interrupted');
  const brand=await page.title();
  assert.match(brand,/Media God/i,'staged browser title must not be Base44');
}finally{
  await browser.close();
}
