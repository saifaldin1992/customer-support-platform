// Prints a new pair of notification keys for .env. Usage: npm run push-keys
import { newPushKeys } from '../src/push.js';
const { publicKey, privateKey } = newPushKeys();
console.log(`PUSH_PUBLIC_KEY=${publicKey}\nPUSH_PRIVATE_KEY=${privateKey}`);
