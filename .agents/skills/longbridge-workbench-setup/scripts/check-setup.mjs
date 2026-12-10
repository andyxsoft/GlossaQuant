import { lstatSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const scope = 'presence-only';
const supportedPlatform = process.platform === 'darwin';

function checkMetadata(check) {
  try {
    return check();
  } catch (error) {
    return error.code === 'ENOENT' || error.code === 'ENOTDIR' ? false : null;
  }
}

function hasFile(path) {
  return checkMetadata(() => lstatSync(path).isFile());
}

function hasSdkCacheEntry(directory) {
  return checkMetadata(() => {
    if (!lstatSync(directory).isDirectory()) return false;

    // The SDK names cache files after Client IDs. Keep every filename local.
    return readdirSync(directory, { withFileTypes: true }).some(
      (entry) => entry.isFile() && entry.name.length <= 128 && !/[^A-Za-z0-9_-]/u.test(entry.name),
    );
  });
}

if (!supportedPlatform) {
  console.log(JSON.stringify({ scope, supportedPlatform }));
} else {
  const userDirectory = homedir();
  const appDirectory = join(userDirectory, 'Library', 'Application Support', 'local.trading.workbench');
  const sdkDirectory = join(userDirectory, '.longbridge', 'openapi');
  const legacyTokenDirectory = join(userDirectory, '.longport', 'openapi', 'tokens');
  const oauthNames = ['LONGPORT_CLIENT_ID', 'LONGBRIDGE_CLIENT_ID'];
  const apiKeyNames = ['APP_KEY', 'APP_SECRET', 'ACCESS_TOKEN'];
  const isInEnvironment = (name) => Object.hasOwn(process.env, name);

  console.log(JSON.stringify({
    scope,
    supportedPlatform,
    local: {
      oauthClientIdEnvironment: oauthNames.some(isInEnvironment),
      oauthClientIdFile: hasFile(join(sdkDirectory, 'workbench', 'client-id')) || hasFile(join(appDirectory, 'longport-client-id')),
      sdkOAuthCacheEntry: hasSdkCacheEntry(join(sdkDirectory, 'tokens')) || hasSdkCacheEntry(legacyTokenDirectory),
      apiKeyEnvironment: apiKeyNames.every((name) => isInEnvironment(`LONGBRIDGE_${name}`) || isInEnvironment(`LONGPORT_${name}`)),
      marketCacheFile: hasFile(join(appDirectory, 'market.sqlite3')),
    },
  }, null, 2));
}
