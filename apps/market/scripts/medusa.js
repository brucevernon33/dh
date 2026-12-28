const { randomBytes } = require('node:crypto');

// Runs a Medusa command. Medusa and Mercur send usage data if these variables are not set.
process.env.MEDUSA_DISABLE_TELEMETRY = 'true';
process.env.MERCUR_DISABLE_TELEMETRY = 'true';
// `medusa start` selects the production mode. The local secret needs the development mode.
process.env.NODE_ENV ||= 'development';
if (process.argv[2] === 'build') {
  // The build reads the configuration, but it opens no connection.
  process.env.MARKET_DATABASE_URL = 'postgres://build/build';
  process.env.MARKET_SECRET = `whsec_${randomBytes(32).toString('base64')}`;
}
if (process.argv[2] === 'start') {
  process.argv.push('-H', process.env.MARKET_HOST || '127.0.0.1');
  process.argv.push('-p', process.env.MARKET_PORT || '4002');
}
require('@medusajs/cli/cli.js');
