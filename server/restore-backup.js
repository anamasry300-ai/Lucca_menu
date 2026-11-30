// Usage: BACKUP_KEY=... node restore-backup.js data/backups/orders-123.json.enc > orders.json
const fs = require('fs');
const crypto = require('crypto');
const key = crypto.scryptSync(process.env.BACKUP_KEY || '', 'lucca-backup-v1', 32);
const buf = fs.readFileSync(process.argv[2]);
const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
d.setAuthTag(buf.subarray(12, 28));
process.stdout.write(Buffer.concat([d.update(buf.subarray(28)), d.final()]));
