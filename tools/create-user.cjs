// Run locally; never paste the generated password into Google Sheets.
const {randomBytes,randomUUID,pbkdf2Sync}=require('node:crypto');
const username=(process.argv[2]||'').trim().toLowerCase();
if(!/^[a-z0-9_.-]{3,64}$/.test(username)){console.error('Usage: node tools/create-user.cjs <username>');process.exit(1);}
const password=randomBytes(24).toString('base64url'),salt=randomBytes(16),iterations=600000,hash=pbkdf2Sync(password,salt,iterations,32,'sha256').toString('hex');
console.log('Password (save locally in a password manager; NOT in Sheets): '+password);
console.log('Paste this TSV row into Users!A2 (or next free row):');
console.log(['USR-'+randomUUID(),username,hash,salt.toString('hex'),iterations,'TRUE',new Date().toISOString()].join('\t'));
