// Creates the platform administrator of the throw-away stack: a plain member of "demo", not its administrator. Prints the
// account's id, which ci-stack.sh gives to the API as PLATFORM_OWNER_SUBS.
import { createUser } from './kc.mjs';

const owner = await createUser({ username: 'owner.demo', password: process.env.DEMO_USER_PASSWORD, firstName: 'Platform', lastName: 'Owner' });
console.log(owner.id);
