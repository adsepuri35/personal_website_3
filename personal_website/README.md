# React + Vite

## Hyperoptimize deployment

The portfolio's Vercel project uses the `personal_website` root and Node.js 24. On its Hobby plan, use a private Vercel Blob store named `hyperoptimize` connected to the Production environment. This provides `BLOB_READ_WRITE_TOKEN`. Set a sensitive Production variable named `WORKOUT_PASSWORD_HASH` to a fresh 16-byte hex salt and 32-byte scrypt hash joined by a colon. Use a separate, randomly generated production password.

The next production build enables `/hyperoptimize` and the portfolio's workout sign-in link when both variables are present. Rotating the password hash and redeploying invalidates current sessions. `npm run dev` continues to use the local password hash and log file.

Run `node --test tests/workout-production.test.js` to check production authentication and concurrent storage updates.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh
