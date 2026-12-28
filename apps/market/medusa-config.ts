import { withMercur } from '@mercurjs/core';
import { readEnv } from './src/env';

const env = readEnv();

// `medusa` reads this value.
module.exports = withMercur({
  projectConfig: {
    databaseUrl: env.databaseUrl,
    // Nobody signs in here. Thus, a new secret at each start is correct.
    http: {
      storeCors: '',
      adminCors: '',
      vendorCors: '',
      authCors: '',
      jwtSecret: env.sessionSecret,
      cookieSecret: env.sessionSecret,
    },
  },
  modules: [
    { resolve: '@mercurjs/core/modules/admin-ui', options: { disable: true } },
    { resolve: '@mercurjs/core/modules/vendor-ui', options: { disable: true } },
  ],
});
