// Run:  npm run test-ai     (checks that the shopping assistant can reach Gemini and tells you why not, if it can't)
require('./env');
require('./shopper').selfTest().then(ok => process.exit(ok ? 0 : 1));
