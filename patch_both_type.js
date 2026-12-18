const fs = require('fs');

// linkBot.js
let l = fs.readFileSync('src/linkBot.js', 'utf8');
l = l.replace(
  "db.getCollection('channels').filter(c => c.type === 'link')",
  "db.getCollection('channels').filter(c => c.type === 'link' || c.type === 'both')"
);
fs.writeFileSync('src/linkBot.js', l);
console.log('linkBot patched');

// fileBot.js
let f = fs.readFileSync('src/fileBot.js', 'utf8');
f = f.replace(
  "db.getCollection('channels').filter(c => c.type === 'file')",
  "db.getCollection('channels').filter(c => c.type === 'file' || c.type === 'both')"
);
fs.writeFileSync('src/fileBot.js', f);
console.log('fileBot patched');
