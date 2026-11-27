// Public key that database update files must be signed with (Ed25519, base64).
// Empty = remote updates are off. Set it with `npm run update:keygen` (see tools/README.md).
export const UPDATE_PUBLIC_KEY = '';

/** Where the app looks for updates: assets attached to the latest GitHub Release of the project repo. */
export const UPDATE_MANIFEST_URL = 'https://github.com/Emarshall1314/health/releases/latest/download/latest.json';
