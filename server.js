'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scryptAsync = promisify(crypto.scrypt);
const tls = require('node:tls');
const readline = require('node:readline');
const ROOT = __dirname;

try { for (const line of fs.readFileSync(path.join(ROOT,'.env'),'utf8').split(/\r?\n/)) { const match=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if(match&&!process.env[match[1]])process.env[match[1]]=match[2].replace(/^['"]|['"]$/g,''); } } catch {}
const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const USE_TURSO = Boolean(process.env.TURSO_DATABASE_URL || process.env.TURSO_AUTH_TOKEN);
if (USE_TURSO && (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN)) throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must both be configured');
if (process.env.VERCEL && !USE_TURSO) throw new Error('Connect Turso and set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel before deploying.');
const tursoClient = USE_TURSO ? require('@libsql/client').createClient({url:process.env.TURSO_DATABASE_URL,authToken:process.env.TURSO_AUTH_TOKEN}) : null;
function initLocalDatabase(){
const {DatabaseSync}=require('node:sqlite');
const DB_PATH=path.join(ROOT,'kasir.sqlite');
fs.mkdirSync(path.dirname(DB_PATH),{recursive:true});
const raw=new DatabaseSync(DB_PATH);
raw.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sku TEXT NOT NULL DEFAULT '',
    cost_price INTEGER,
    category TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '📦',
    price INTEGER NOT NULL CHECK(price >= 0),
    stock INTEGER NOT NULL CHECK(stock >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    total INTEGER NOT NULL CHECK(total >= 0),
    items_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS stores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    store_id INTEGER REFERENCES stores(id)
  );
  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pending_registrations (
    email TEXT PRIMARY KEY,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    store_name TEXT NOT NULL DEFAULT 'Toko',
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS password_resets (
    email TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
`);
const userSchema=raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql||'';
if(/CHECK\s*\(\s*id\s*=\s*1\s*\)/i.test(userSchema)){
  raw.exec('PRAGMA foreign_keys=OFF');raw.exec('BEGIN IMMEDIATE');
  try{raw.exec('CREATE TABLE users_new(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT NOT NULL UNIQUE,password_salt TEXT NOT NULL,password_hash TEXT NOT NULL)');raw.exec('INSERT INTO users_new(id,email,password_salt,password_hash) SELECT id,email,password_salt,password_hash FROM users');raw.exec('CREATE TABLE auth_sessions_new(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users_new(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL)');raw.exec('INSERT INTO auth_sessions_new(token_hash,user_id,expires_at) SELECT token_hash,user_id,expires_at FROM auth_sessions');raw.exec('DROP TABLE auth_sessions');raw.exec('DROP TABLE users');raw.exec('ALTER TABLE users_new RENAME TO users');raw.exec('ALTER TABLE auth_sessions_new RENAME TO auth_sessions');raw.exec('COMMIT')}catch(error){raw.exec('ROLLBACK');throw error}raw.exec('PRAGMA foreign_keys=ON');
}
const userColumns=raw.prepare('PRAGMA table_info(users)').all();
if(!userColumns.some(column=>column.name==='store_id'))raw.exec('ALTER TABLE users ADD COLUMN store_id INTEGER REFERENCES stores(id)');
const pendingColumns=raw.prepare('PRAGMA table_info(pending_registrations)').all();
if(!pendingColumns.some(column=>column.name==='store_name'))raw.exec("ALTER TABLE pending_registrations ADD COLUMN store_name TEXT NOT NULL DEFAULT 'Toko'");
const productColumns=raw.prepare('PRAGMA table_info(products)').all();
if(!productColumns.some(column=>column.name==='store_id'))raw.exec('ALTER TABLE products ADD COLUMN store_id INTEGER REFERENCES stores(id)');
if(!raw.prepare('PRAGMA table_info(products)').all().some(column=>column.name==='sku'))raw.exec("ALTER TABLE products ADD COLUMN sku TEXT NOT NULL DEFAULT ''");
if(!raw.prepare('PRAGMA table_info(products)').all().some(column=>column.name==='cost_price'))raw.exec('ALTER TABLE products ADD COLUMN cost_price INTEGER');
if(!raw.prepare('PRAGMA table_info(products)').all().some(column=>column.name==='type'))raw.exec("ALTER TABLE products ADD COLUMN type TEXT NOT NULL DEFAULT ''");
if(!raw.prepare('PRAGMA table_info(products)').all().some(column=>column.name==='model'))raw.exec("ALTER TABLE products ADD COLUMN model TEXT NOT NULL DEFAULT ''");
const currentTransactionColumns=raw.prepare('PRAGMA table_info(transactions)').all();
if(!currentTransactionColumns.some(column=>column.name==='store_id'))raw.exec('ALTER TABLE transactions ADD COLUMN store_id INTEGER REFERENCES stores(id)');
for(const user of raw.prepare('SELECT id,email FROM users WHERE store_id IS NULL ORDER BY id').all()){
  const suggested=user.id===1?'Bunian Jokna':(user.email.split('@')[0].replace(/[._-]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase())+' Store');
  const created=raw.prepare('INSERT INTO stores(name) VALUES(?)').run(suggested);raw.prepare('UPDATE users SET store_id=? WHERE id=?').run(Number(created.lastInsertRowid),user.id);
}
const firstStore=raw.prepare('SELECT store_id FROM users ORDER BY id LIMIT 1').get()?.store_id;
if(firstStore){raw.prepare('UPDATE products SET store_id=? WHERE store_id IS NULL').run(firstStore);raw.prepare('UPDATE transactions SET store_id=? WHERE store_id IS NULL').run(firstStore)}
if (!raw.prepare('PRAGMA table_info(products)').all().some(column => column.name === 'image')) {
  raw.exec('ALTER TABLE products ADD COLUMN image TEXT');
}
const transactionColumns = raw.prepare('PRAGMA table_info(transactions)').all();
if (!transactionColumns.some(column => column.name === 'paid')) {
  raw.exec('ALTER TABLE transactions ADD COLUMN paid INTEGER NOT NULL DEFAULT 0');
  raw.exec('UPDATE transactions SET paid=total');
}
if (!transactionColumns.some(column => column.name === 'change_amount')) {
  raw.exec('ALTER TABLE transactions ADD COLUMN change_amount INTEGER NOT NULL DEFAULT 0');
}
if(!currentTransactionColumns.some(column=>column.name==='external_ref'))raw.exec("ALTER TABLE transactions ADD COLUMN external_ref TEXT NOT NULL DEFAULT ''");
if(!currentTransactionColumns.some(column=>column.name==='discount'))raw.exec('ALTER TABLE transactions ADD COLUMN discount INTEGER NOT NULL DEFAULT 0');
raw.exec("CREATE UNIQUE INDEX IF NOT EXISTS products_store_sku_unique ON products(store_id, sku COLLATE NOCASE) WHERE sku <> ''");
raw.exec("CREATE UNIQUE INDEX IF NOT EXISTS transactions_store_external_ref_unique ON transactions(store_id, external_ref COLLATE NOCASE) WHERE external_ref <> ''");
const productStores=raw.prepare('SELECT DISTINCT store_id FROM products WHERE store_id IS NOT NULL').all();for(const store of productStores){const rows=raw.prepare('SELECT id,sku FROM products WHERE store_id=? ORDER BY created_at,id').all(store.store_id);let max=rows.reduce((n,row)=>{const match=String(row.sku||'').match(/^P(\d+)$/);return match?Math.max(n,Number(match[1])):n},0);for(const row of rows){if(!/^P\d+$/.test(String(row.sku||''))){max++;raw.prepare('UPDATE products SET sku=? WHERE store_id=? AND id=?').run('P'+String(max).padStart(3,'0'),store.store_id,row.id)}}}

return raw;
}
const localDb=USE_TURSO?null:initLocalDatabase();
function makeDb(source,isRemote){return {prepare(sql){return {async get(...args){if(!isRemote)return source.prepare(sql).get(...args);const result=await source.execute({sql,args});return result.rows[0]},async all(...args){if(!isRemote)return source.prepare(sql).all(...args);const result=await source.execute({sql,args});return result.rows},async run(...args){if(!isRemote)return source.prepare(sql).run(...args);const result=await source.execute({sql,args});return {changes:Number(result.rowsAffected||0),lastInsertRowid:Number(result.lastInsertRowid||0)}}}},async exec(sql){if(!isRemote)return source.exec(sql);for(const statement of sql.split(';').map(value=>value.trim()).filter(Boolean))await source.execute(statement)},async transaction(callback){if(!isRemote){source.exec('BEGIN IMMEDIATE');try{const result=await callback(db);source.exec('COMMIT');return result}catch(error){source.exec('ROLLBACK');throw error}}const tx=await source.transaction('write');try{const result=await callback(makeDb(tx,true));await tx.commit();return result}catch(error){await tx.rollback();throw error}}}}
const db=makeDb(USE_TURSO?tursoClient:localDb,USE_TURSO);
const databaseReady=USE_TURSO?(async()=>{await tursoClient.batch([
"CREATE TABLE IF NOT EXISTS stores(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
"CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT NOT NULL UNIQUE,password_salt TEXT NOT NULL,password_hash TEXT NOT NULL,store_id INTEGER REFERENCES stores(id))",
"CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,name TEXT NOT NULL,sku TEXT NOT NULL DEFAULT '',cost_price INTEGER,category TEXT NOT NULL,type TEXT NOT NULL DEFAULT '',model TEXT NOT NULL DEFAULT '',emoji TEXT NOT NULL DEFAULT '📦',price INTEGER NOT NULL CHECK(price>=0),stock INTEGER NOT NULL CHECK(stock>=0),image TEXT,store_id INTEGER REFERENCES stores(id),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
"CREATE TABLE IF NOT EXISTS transactions(id INTEGER PRIMARY KEY AUTOINCREMENT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,total INTEGER NOT NULL CHECK(total>=0),paid INTEGER NOT NULL DEFAULT 0,change_amount INTEGER NOT NULL DEFAULT 0,items_json TEXT NOT NULL,store_id INTEGER REFERENCES stores(id),external_ref TEXT NOT NULL DEFAULT '',discount INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE IF NOT EXISTS auth_sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL)",
"CREATE TABLE IF NOT EXISTS pending_registrations(email TEXT PRIMARY KEY,password_salt TEXT NOT NULL,password_hash TEXT NOT NULL,store_name TEXT NOT NULL DEFAULT 'Toko',code_hash TEXT NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE IF NOT EXISTS password_resets(email TEXT PRIMARY KEY,code_hash TEXT NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0)"
]) ;const productColumns=await tursoClient.execute('PRAGMA table_info(products)');if(!productColumns.rows.some(column=>column.name==='sku'))await tursoClient.execute("ALTER TABLE products ADD COLUMN sku TEXT NOT NULL DEFAULT ''");if(!productColumns.rows.some(column=>column.name==='cost_price'))await tursoClient.execute('ALTER TABLE products ADD COLUMN cost_price INTEGER');const transactionColumns=await tursoClient.execute('PRAGMA table_info(transactions)');if(!transactionColumns.rows.some(column=>column.name==='external_ref'))await tursoClient.execute("ALTER TABLE transactions ADD COLUMN external_ref TEXT NOT NULL DEFAULT ''");if(!transactionColumns.rows.some(column=>column.name==='discount'))await tursoClient.execute('ALTER TABLE transactions ADD COLUMN discount INTEGER NOT NULL DEFAULT 0');await tursoClient.execute("CREATE UNIQUE INDEX IF NOT EXISTS products_store_sku_unique ON products(store_id,sku COLLATE NOCASE) WHERE sku <> ''");await tursoClient.execute("CREATE UNIQUE INDEX IF NOT EXISTS transactions_store_external_ref_unique ON transactions(store_id,external_ref COLLATE NOCASE) WHERE external_ref <> ''");const productStores=await tursoClient.execute('SELECT DISTINCT store_id FROM products WHERE store_id IS NOT NULL');for(const store of productStores.rows){const rows=await tursoClient.execute({sql:'SELECT id,sku FROM products WHERE store_id=? ORDER BY created_at,id',args:[store.store_id]});let max=0;for(const row of rows.rows){const match=String(row.sku||'').match(/^P(\d+)$/);if(match)max=Math.max(max,Number(match[1]))}for(const row of rows.rows){if(!/^P\d+$/.test(String(row.sku||''))){max++;await tursoClient.execute({sql:'UPDATE products SET sku=? WHERE store_id=? AND id=?',args:['P'+String(max).padStart(3,'0'),store.store_id,row.id]})}}}})():Promise.resolve();
const initialProducts=[['p1','Kopi Arabika','Minuman','☕',18000,24],['p2','Roti Cokelat','Makanan','🥐',12000,4],['p3','Teh Lemon','Minuman','🍋',10000,18],['p4','Keripik Kentang','Camilan','🥔',9000,31],['p5','Susu Oat','Minuman','🥛',22000,3],['p6','Donat Gula','Makanan','🍩',8000,14],['p7','Air Mineral','Minuman','💧',5000,40],['p8','Brownies','Makanan','🍫',15000,9],['p9','Granola Bar','Camilan','🍪',11000,2]];
const getProducts=db.prepare('SELECT id,name,sku,cost_price AS costPrice,category,type,model,emoji,price,stock,image FROM products WHERE store_id=? ORDER BY name COLLATE NOCASE');
const productById=db.prepare('SELECT id,name,sku,cost_price AS costPrice,category,type,model,emoji,price,stock,image FROM products WHERE store_id=? AND id=?');
const insertProduct=db.prepare('INSERT INTO products(id,name,sku,cost_price,category,type,model,emoji,price,stock,image,store_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
const updateProduct=db.prepare('UPDATE products SET name=?,sku=?,cost_price=?,category=?,type=?,model=?,emoji=?,price=?,stock=?,image=? WHERE store_id=? AND id=?');
const deleteProduct=db.prepare('DELETE FROM products WHERE store_id=? AND id=?');
const dailySummary=db.prepare("SELECT COALESCE(SUM(total),0) AS sales,COUNT(*) AS transactions FROM transactions WHERE store_id=? AND date(created_at,'+7 hours')=date('now','+7 hours')");
const scalar=db.prepare('SELECT COUNT(*) AS count FROM products WHERE store_id=?');
const lows=db.prepare('SELECT COUNT(*) AS count FROM products WHERE store_id=? AND stock<=5');
function json(res, status, data, headers={}) {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', ...headers });
  res.end(JSON.stringify(data));
}
function readBody(req) {
  if(req.body!==undefined){try{return Promise.resolve(typeof req.body==='string'?JSON.parse(req.body):req.body)}catch{return Promise.reject(new Error('JSON tidak valid'))}}
  return new Promise((resolve,reject)=>{
    let body='', size=0;
    req.on('data', chunk=>{size+=chunk.length;if(size>3_000_000){reject(new Error('Request terlalu besar'));req.destroy()}else body+=chunk});
    req.on('end',()=>{try{resolve(body?JSON.parse(body):{})}catch{reject(new Error('JSON tidak valid'))}});
    req.on('error',reject);
  });
}
async function nextSku(storeId){const rows=await db.prepare('SELECT sku FROM products WHERE store_id=?').all(storeId),sales=await db.prepare('SELECT items_json AS itemsJson FROM transactions WHERE store_id=?').all(storeId);let max=0;const see=sku=>{const match=String(sku||'').match(/^P(\d+)$/);if(match)max=Math.max(max,Number(match[1]))};for(const row of rows)see(row.sku);for(const sale of sales){try{for(const item of JSON.parse(sale.itemsJson))see(item.sku)}catch{}}return 'P'+String(max+1).padStart(3,'0')}
async function duplicateVariant(storeId,p,excludeId=''){return db.prepare("SELECT id FROM products WHERE store_id=? AND lower(trim(name))=lower(trim(?)) AND lower(trim(type))=lower(trim(?)) AND lower(trim(model))=lower(trim(?)) AND id<>? LIMIT 1").get(storeId,p.name,p.type||'',p.model||'',excludeId)}
function validProduct(p) {
  return p && typeof p.name==='string' && p.name.trim() && (p.sku===undefined || (typeof p.sku==='string' && p.sku.trim().length<=80)) && Number.isSafeInteger(Number(p.costPrice)) && Number(p.costPrice)>=0 && typeof p.category==='string' && p.category.trim()
    && Number.isSafeInteger(Number(p.price)) && Number(p.price)>=0
    && Number.isSafeInteger(Number(p.stock)) && Number(p.stock)>=0
    && (p.type===undefined || (typeof p.type==='string' && p.type.trim().length<=80))
    && (p.model===undefined || (typeof p.model==='string' && p.model.trim().length<=80))
    && (p.image===undefined || p.image===null || p.image==='' || (typeof p.image==='string' && p.image.length<=2_500_000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.image)));
}

const validEmail=email=>typeof email==='string'&&email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const normalizeEmail=email=>String(email||'').trim().toLowerCase();
const hashToken=value=>crypto.createHash('sha256').update(value).digest('hex');
async function passwordDigest(password,salt){return Buffer.from(await scryptAsync(password,salt,64)).toString('hex')}
function safeEqualHex(a,b){try{const left=Buffer.from(a,'hex'),right=Buffer.from(b,'hex');return left.length===right.length&&crypto.timingSafeEqual(left,right)}catch{return false}}
function sessionToken(req){const cookies=Object.fromEntries((req.headers.cookie||'').split(';').map(part=>part.trim().split('=').map(decodeURIComponent)).filter(pair=>pair.length===2));return cookies.bj_session||''}
async function findSession(req){const token=sessionToken(req);if(!token)return null;return await db.prepare('SELECT users.id,users.email,users.store_id,stores.name AS store_name,auth_sessions.token_hash FROM auth_sessions JOIN users ON users.id=auth_sessions.user_id JOIN stores ON stores.id=users.store_id WHERE auth_sessions.token_hash=? AND auth_sessions.expires_at>?').get(hashToken(token),Date.now())||null}
function sessionHeaders(token){return {'Set-Cookie':'bj_session='+encodeURIComponent(token)+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000'+(process.env.NODE_ENV==='production'?'; Secure':'')}}
async function createSession(userId,res){const token=crypto.randomBytes(32).toString('hex');await db.prepare('INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token),userId,Date.now()+30*24*60*60*1000);return sessionHeaders(token)}

async function sendOtpEmail(to,purpose,code){
  const host=process.env.SMTP_HOST,port=Number(process.env.SMTP_PORT||465),user=process.env.SMTP_USER,pass=process.env.SMTP_PASS,from=process.env.SMTP_FROM||user;
  if(!host||!user||!pass||!from)throw new Error('SMTP belum diatur. Isi SMTP_HOST, SMTP_USER, SMTP_PASS, dan SMTP_FROM di file .env.');
  if(port!==465)throw new Error('Gunakan SMTP port 465 dengan TLS.');
  if(/[\r\n]/.test(from)||/[\r\n]/.test(to))throw new Error('Alamat email pengirim atau penerima tidak valid.');
  const address=(from.match(/<([^>]+)>/)||[])[1]||from;
  const socket=tls.connect({host,port,servername:host});socket.setTimeout(15000,()=>socket.destroy(new Error('Koneksi SMTP timeout')));
  await new Promise((resolve,reject)=>{socket.once('secureConnect',resolve);socket.once('error',reject)});
  const lines=readline.createInterface({input:socket,crlfDelay:Infinity}),iterator=lines[Symbol.asyncIterator]();
  async function reply(){let text='';while(true){const item=await iterator.next();if(item.done)throw new Error('Koneksi SMTP terputus');const line=item.value;text+=line+'\n';const match=line.match(/^(\d{3})([ -])/);if(match&&match[2]===' ')return{code:Number(match[1]),text}}}
  async function command(value,expected){socket.write(value+'\r\n');const result=await reply();if(!expected.includes(result.code))throw new Error('SMTP menolak perintah ('+result.code+'): '+result.text.trim().slice(0,160));return result}
  try{let result=await reply();if(result.code!==220)throw new Error('Server SMTP tidak siap');await command('EHLO bunian-jokna.local',[250]);await command('AUTH LOGIN',[334]);await command(Buffer.from(user).toString('base64'),[334]);await command(Buffer.from(pass).toString('base64'),[235]);await command('MAIL FROM:<'+address+'>',[250]);await command('RCPT TO:<'+to+'>',[250,251]);await command('DATA',[354]);const subject=purpose==='register'?'Kode verifikasi akun Bunian Jokna':'Kode reset kata sandi Bunian Jokna';const text='Kode OTP Bunian Jokna: '+code+'\n\nKode ini berlaku 15 menit. Jangan bagikan kode ini kepada siapa pun.';const encoded=Buffer.from(text).toString('base64').match(/.{1,76}/g).join('\r\n');const message=['From: '+from,'To: '+to,'Subject: =?UTF-8?B?'+Buffer.from(subject).toString('base64')+'?=','MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',encoded].join('\r\n');socket.write(message+'\r\n.\r\n');result=await reply();if(result.code!==250)throw new Error('Server SMTP gagal menerima email');await command('QUIT',[221]);}finally{lines.close();socket.end()}
}
const userByEmail=db.prepare('SELECT users.id,users.email,users.password_salt,users.password_hash,users.store_id,stores.name AS store_name FROM users JOIN stores ON stores.id=users.store_id WHERE users.email=?');
const userCount=db.prepare('SELECT COUNT(*) AS n FROM users');
async function authApi(req,res,url){
  if(url.pathname==='/api/auth/status'&&req.method==='GET'){const session=await findSession(req),userTotal=await userCount.get();return json(res,200,{hasAccount:userTotal.n>0,authenticated:!!session,email:session?.email||null,storeName:session?.store_name||null})}
  if(url.pathname==='/api/auth/setup'&&req.method==='POST')return json(res,410,{error:'Gunakan pendaftaran dengan verifikasi OTP.'});
  if(url.pathname==='/api/auth/register'&&req.method==='POST'){
    const body=await readBody(req),email=normalizeEmail(body.email),password=body.password,storeName=String(body.storeName||'').trim();
    if(!validEmail(email)||typeof password!=='string'||password.length<8||password.length>128||!storeName||storeName.length>80)return json(res,400,{error:'Masukkan nama toko, email valid, dan sandi minimal 8 karakter'});
    if(await userByEmail.get(email))return json(res,409,{error:'Email ini sudah terdaftar. Silakan login.'});
    const salt=crypto.randomBytes(16).toString('hex'),digest=await passwordDigest(password,salt),code=String(crypto.randomInt(1000,10000)),expires=Date.now()+15*60*1000;
    await db.prepare('INSERT INTO pending_registrations(email,password_salt,password_hash,store_name,code_hash,expires_at,attempts) VALUES(?,?,?,?,?,?,0) ON CONFLICT(email) DO UPDATE SET password_salt=excluded.password_salt,password_hash=excluded.password_hash,store_name=excluded.store_name,code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0').run(email,salt,digest,storeName,hashToken(email+':'+code),expires);
    try{await sendOtpEmail(email,'register',code)}catch(error){await db.prepare('DELETE FROM pending_registrations WHERE email=?').run(email);return json(res,503,{error:error.message})}
    return json(res,200,{message:'Kode verifikasi sudah dikirim ke email.'});
  }
  if(url.pathname==='/api/auth/verify-registration'&&req.method==='POST'){
    const body=await readBody(req),email=normalizeEmail(body.email),code=String(body.code||''),pending=await db.prepare('SELECT password_salt,password_hash,store_name,code_hash,expires_at,attempts FROM pending_registrations WHERE email=?').get(email);
    if(!validEmail(email)||!pending||pending.expires_at<Date.now()||pending.attempts>=5)return json(res,400,{error:'Kode OTP tidak valid atau sudah kedaluwarsa'});
    if(!safeEqualHex(hashToken(email+':'+code),pending.code_hash)){const attempts=pending.attempts+1;if(attempts>=5)await db.prepare('DELETE FROM pending_registrations WHERE email=?').run(email);else await db.prepare('UPDATE pending_registrations SET attempts=? WHERE email=?').run(attempts,email);return json(res,400,{error:'Kode OTP tidak valid atau sudah kedaluwarsa'})}
    try{const userId=await db.transaction(async tx=>{const store=await tx.prepare('INSERT INTO stores(name) VALUES(?)').run(pending.store_name);const storeId=Number(store.lastInsertRowid);const result=await tx.prepare('INSERT INTO users(email,password_salt,password_hash,store_id) VALUES(?,?,?,?)').run(email,pending.password_salt,pending.password_hash,storeId);const existing=await tx.prepare('SELECT COUNT(*) AS n FROM products').get();if(!Number(existing.n))for(const [id,name,category,emoji,price,stock] of initialProducts)await tx.prepare("INSERT INTO products(id,name,category,type,model,emoji,price,stock,store_id) VALUES(?,?,?,'','',?,?,?,?)").run(id,name,category,emoji,price,stock,storeId);await tx.prepare('DELETE FROM pending_registrations WHERE email=?').run(email);return Number(result.lastInsertRowid)});const headers=await createSession(userId,res);return json(res,201,{email,storeName:pending.store_name},{...headers})}catch{return json(res,409,{error:'Pendaftaran tidak berhasil. Periksa kembali email tersebut.'})}
  }
  if(url.pathname==='/api/auth/login'&&req.method==='POST'){
    const body=await readBody(req),email=normalizeEmail(body.email),password=body.password,user=await userByEmail.get(email);
    if(!user||typeof password!=='string'||!safeEqualHex(await passwordDigest(password,user.password_salt),user.password_hash))return json(res,401,{error:'Email atau sandi salah'});
    const headers=await createSession(user.id,res);return json(res,200,{email:user.email,storeName:user.store_name},{...headers});
  }
  if(url.pathname==='/api/auth/logout'&&req.method==='POST'){
    const token=sessionToken(req);if(token)await db.prepare('DELETE FROM auth_sessions WHERE token_hash=?').run(hashToken(token));
    return json(res,200,{ok:true},{'Set-Cookie':'bj_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
  }
  if(url.pathname==='/api/auth/forgot'&&req.method==='POST'){
    const body=await readBody(req),email=normalizeEmail(body.email),user=await userByEmail.get(email);
    if(validEmail(email)&&user){const code=String(crypto.randomInt(1000,10000));await db.prepare('INSERT INTO password_resets(email,code_hash,expires_at,attempts) VALUES(?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0').run(email,hashToken(email+':'+code),Date.now()+15*60*1000);try{await sendOtpEmail(email,'reset',code)}catch(error){await db.prepare('DELETE FROM password_resets WHERE email=?').run(email);return json(res,503,{error:error.message})}}
    return json(res,200,{message:'Jika email terdaftar, kode OTP sudah dikirim.'});
  }
  if(url.pathname==='/api/auth/reset'&&req.method==='POST'){
    const body=await readBody(req),email=normalizeEmail(body.email),code=String(body.code||''),password=body.password,reset=await db.prepare('SELECT code_hash,expires_at,attempts FROM password_resets WHERE email=?').get(email);
    if(!validEmail(email)||!reset||reset.expires_at<Date.now()||reset.attempts>=5)return json(res,400,{error:'Kode OTP tidak valid atau sudah kedaluwarsa'});
    if(!safeEqualHex(hashToken(email+':'+code),reset.code_hash)){const attempts=reset.attempts+1;if(attempts>=5)await db.prepare('DELETE FROM password_resets WHERE email=?').run(email);else await db.prepare('UPDATE password_resets SET attempts=? WHERE email=?').run(attempts,email);return json(res,400,{error:'Kode OTP tidak valid atau sudah kedaluwarsa'})}
    if(typeof password!=='string'||password.length<8||password.length>128)return json(res,400,{error:'Sandi baru minimal 8 karakter'});
    const user=await userByEmail.get(email);if(!user)return json(res,400,{error:'Akun tidak ditemukan'});const salt=crypto.randomBytes(16).toString('hex'),digest=await passwordDigest(password,salt);await db.prepare('UPDATE users SET password_salt=?,password_hash=? WHERE id=?').run(salt,digest,user.id);await db.prepare('DELETE FROM password_resets WHERE email=?').run(email);await db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(user.id);const headers=await createSession(user.id,res);return json(res,200,{email,storeName:user.store_name},{...headers});
  }
  return null;
}
async function api(req,res,url) {
  await databaseReady;
  if(url.pathname.startsWith('/api/auth/')){const result=await authApi(req,res,url);if(result!==null)return result;}
  const session=await findSession(req);
  if(!session)return json(res,401,{error:'Silakan login terlebih dahulu'});
  const storeId=Number(session.store_id);
  if(url.pathname==='/api/profile'&&req.method==='PUT'){const body=await readBody(req),storeName=typeof body.storeName==='string'?body.storeName.trim():'';if(!storeName||storeName.length>80)return json(res,400,{error:'Nama toko harus 1–80 karakter'});await db.prepare('UPDATE stores SET name=? WHERE id=?').run(storeName,storeId);return json(res,200,{storeName})}
  if(url.pathname==='/api/products'&&req.method==='GET')return json(res,200,await getProducts.all(storeId));
  if(url.pathname==='/api/reports'&&req.method==='GET'){
    const from=url.searchParams.get('from'),to=url.searchParams.get('to');
    const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T00:00:00Z'));
    if(!validDate(from)||!validDate(to)||from>to)return json(res,400,{error:'Rentang tanggal tidak valid'});
    const rows=await db.prepare("SELECT id,created_at AS createdAt,total,paid,change_amount AS change,discount,items_json AS itemsJson,external_ref AS externalRef FROM transactions WHERE store_id=? AND date(created_at,'+7 hours') BETWEEN ? AND ? ORDER BY created_at DESC,id DESC").all(storeId,from,to);
    return json(res,200,rows.map(row=>({id:Number(row.id),createdAt:row.createdAt,total:Number(row.total),paid:Number(row.paid),change:Number(row.change),discount:Number(row.discount||0),externalRef:row.externalRef||'',items:JSON.parse(row.itemsJson)})));
  }
  if(url.pathname==='/api/summary'&&req.method==='GET'){
    const [summary,productCount,lowCount]=await Promise.all([dailySummary.get(storeId),scalar.get(storeId),lows.get(storeId)]);
    return json(res,200,{sales:Number(summary.sales),transactions:Number(summary.transactions),productCount:Number(productCount.count),lowCount:Number(lowCount.count)});
  }
  if(url.pathname==='/api/products'&&req.method==='POST'){
    const p=await readBody(req);if(!validProduct(p))return json(res,400,{error:'Data produk tidak valid'});
    const normalized={...p,name:p.name.trim(),type:String(p.type||'').trim(),model:String(p.model||'').trim()};if(await duplicateVariant(storeId,normalized))return json(res,409,{error:'Produk dengan nama, tipe motor, dan variasi ini sudah ada. Edit produk yang sudah terdaftar.'});const product={id:'p'+Date.now()+Math.random().toString(36).slice(2,6),name:normalized.name,sku:await nextSku(storeId),costPrice:Number(p.costPrice),category:p.category.trim(),type:normalized.type,model:normalized.model,emoji:String(p.emoji||'📦').slice(0,8),price:Number(p.price),stock:Number(p.stock),image:p.image||null};
    try{await insertProduct.run(product.id,product.name,product.sku,product.costPrice,product.category,product.type,product.model,product.emoji,product.price,product.stock,product.image,storeId)}catch(error){if(/unique/i.test(error.message))return json(res,409,{error:'Kombinasi nama, tipe motor, dan variasi ini sudah terdaftar. Pilih produk yang sudah ada.'});throw error}
    return json(res,201,product);
  }
  const productMatch=url.pathname.match(/^\/api\/products\/([^/]+)$/);
  if(productMatch){
    const id=decodeURIComponent(productMatch[1]);
    if(req.method==='PUT'){
      const p=await readBody(req);if(!validProduct(p))return json(res,400,{error:'Data produk tidak valid'});const current=await productById.get(storeId,id);if(!current)return json(res,404,{error:'Produk tidak ditemukan'});const normalized={...p,name:p.name.trim(),type:String(p.type||'').trim(),model:String(p.model||'').trim()};if(await duplicateVariant(storeId,normalized,id))return json(res,409,{error:'Produk dengan nama, tipe motor, dan variasi ini sudah ada. Edit produk yang sudah terdaftar.'});const sku=/^P\d+$/.test(String(current.sku||''))?current.sku:await nextSku(storeId);let result;try{result=await updateProduct.run(normalized.name,sku,Number(p.costPrice),p.category.trim(),normalized.type,normalized.model,String(p.emoji||'📦').slice(0,8),Number(p.price),Number(p.stock),p.image||null,storeId,id)}catch(error){if(/unique/i.test(error.message))return json(res,409,{error:'Kode SKU sudah dipakai. Coba simpan kembali.'});throw error}
      return result.changes?json(res,200,await productById.get(storeId,id)):json(res,404,{error:'Produk tidak ditemukan'});
    }
    if(req.method==='DELETE'){
      const result=await deleteProduct.run(storeId,id);
      return result.changes?json(res,200,{ok:true}):json(res,404,{error:'Produk tidak ditemukan'});
    }
  }
  if(url.pathname==='/api/checkout'&&req.method==='POST'){
    const body=await readBody(req),items=body.items,paid=Number(body.paid),discount=Number(body.discount||0),externalRef=String(body.externalRef||'').trim().toUpperCase();
    if(!items||typeof items!=='object'||Array.isArray(items)||!Object.keys(items).length)return json(res,400,{error:'Keranjang kosong'});
    if(!Number.isSafeInteger(paid)||paid<0)return json(res,400,{error:'Nominal pembayaran tidak valid'});
    if(!Number.isSafeInteger(discount)||discount<0)return json(res,400,{error:'Nominal diskon tidak valid'});
    if(externalRef.length>100)return json(res,400,{error:'Nomor pesanan/resi maksimal 100 karakter'});
    if(externalRef&&await db.prepare('SELECT id FROM transactions WHERE store_id=? AND external_ref=? COLLATE NOCASE').get(storeId,externalRef))return json(res,409,{error:'Nomor pesanan/resi ini sudah pernah dicatat'});
    let total=0;const lines=[];
    for(const [id,qty] of Object.entries(items)){
      if(!Number.isSafeInteger(qty)||qty<1)return json(res,400,{error:'Jumlah barang tidak valid'});
      const p=await productById.get(storeId,id);
      if(!p)return json(res,404,{error:'Produk tidak ditemukan'});
      if(p.costPrice===null||p.costPrice===undefined)return json(res,409,{error:'Isi harga beli produk ini dulu agar laporan laba akurat'});
      if(Number(p.stock)<qty)return json(res,409,{error:'Stok '+p.name+' tidak mencukupi'});
      total+=Number(p.price)*qty;lines.push({id,name:p.name,sku:p.sku||'',type:p.type||'',model:p.model||'',image:p.image||null,price:Number(p.price),costPrice:p.costPrice===null||p.costPrice===undefined?null:Number(p.costPrice),qty});
    }
    if(discount>total)return json(res,400,{error:'Diskon tidak boleh melebihi subtotal'});
    total-=discount;
    if(paid<total)return json(res,400,{error:'Uang yang diterima kurang dari total belanja'});
    const change=paid-total,createdAt=new Date().toISOString();
    try{
      const saved=await db.transaction(async tx=>{
        for(const line of lines){
          const result=await tx.prepare('UPDATE products SET stock=stock-? WHERE store_id=? AND id=? AND stock>=?').run(line.qty,storeId,line.id,line.qty);
          if(!result.changes)throw new Error('Stok berubah. Muat ulang lalu coba lagi.');
        }
        return tx.prepare('INSERT INTO transactions(created_at,total,paid,change_amount,items_json,store_id,external_ref,discount) VALUES(?,?,?,?,?,?,?,?)').run(createdAt,total,paid,change,JSON.stringify(lines),storeId,externalRef,discount);
      });
      return json(res,201,{id:Number(saved.lastInsertRowid),createdAt,total,paid,change,discount,externalRef,items:lines});
    }catch(error){return json(res,409,{error:/unique/i.test(error.message)?'Nomor pesanan/resi ini sudah pernah dicatat':error.message})}
  }
  return json(res,404,{error:'Endpoint tidak ditemukan'});
}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
async function handleRequest(req,res){
 await databaseReady;
 let url=new URL(req.url,'http://localhost');
 if(url.pathname==='/api'&&url.searchParams.has('route')){const route=url.searchParams.get('route')||'';url.pathname='/api/'+route.replace(/^\/+|\/+$/g,'');url.searchParams.delete('route')}
 if(url.pathname.startsWith('/api/')){try{await api(req,res,url)}catch(error){if(!res.headersSent)json(res,500,{error:error.message||'Kesalahan server'})}return}
 let pathname;try{pathname=decodeURIComponent(url.pathname)}catch{return json(res,400,{error:'URL tidak valid'})}
 if(pathname==='/')pathname='/index.html';const allowedFiles=new Set(['/index.html','/app.js','/auth.js','/manifest.webmanifest','/service-worker.js','/assets/bunian-jokna-logo.png','/assets/pwa-icon-192.png','/assets/pwa-icon-512.png','/assets/apple-touch-icon.png']);if(!allowedFiles.has(pathname))return json(res,404,{error:'Berkas tidak ditemukan'});const file=path.join(ROOT,'public',pathname.replace(/^\/+/,''));
 fs.readFile(file,(error,content)=>{if(error){res.writeHead(404);return res.end('Not found')}res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(content)});
}
module.exports=handleRequest;
if(require.main===module){const server=http.createServer(handleRequest);server.listen(PORT,HOST,()=>console.log('Kasir berjalan di http://'+HOST+':'+PORT+' · SQLite lokal'));for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{if(localDb)localDb.close();process.exit(0)}))}
