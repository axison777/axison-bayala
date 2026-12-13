import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {randomBytes,scryptSync} from 'node:crypto';
import path from 'node:path';
const remote=Boolean(process.env.DATABASE_URL);
if(process.env.RENDER==='true'&&!remote)throw new Error('DATABASE_URL is required on Render.');
if(remote&&![process.env.CLOUDINARY_CLOUD_NAME,process.env.CLOUDINARY_API_KEY,process.env.CLOUDINARY_API_SECRET].every(Boolean))throw new Error('Cloudinary credentials are required for the remote deployment.');
let pool,database;
if(remote){const {Pool}=await import('pg');pool=new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:15000});}
else{const {DatabaseSync}=await import('node:sqlite');const directory=process.env.DATA_DIR||'/app/data';mkdirSync(directory,{recursive:true});database=new DatabaseSync(path.join(directory,'portfolio.sqlite'));database.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');}
async function query(sql,params=[]){if(pool){let n=0;return (await pool.query(sql.replace(/\?/g,()=>'$'+(++n)),params)).rows;}const stmt=database.prepare(sql);if(/^SELECT/i.test(sql))return stmt.all(...params);stmt.run(...params);return [];}
try{
 for(const sql of JSON.parse(readFileSync('schema-statements.json','utf8')))await query(sql);
 const content=readFileSync('initial-content.json','utf8'),now=new Date().toISOString();
 await query('INSERT INTO portfolio(id,draft,published,updated_at,published_at) VALUES(1,?,?,?,?) ON CONFLICT(id) DO NOTHING',[content,content,now,now]);
 await query('CREATE TABLE IF NOT EXISTS portfolio_content_updates (id TEXT PRIMARY KEY)');
 await query(remote ? 'BEGIN' : 'BEGIN IMMEDIATE');
 try {
  const [row] = await query('SELECT draft,published FROM portfolio WHERE id=1' + (remote ? ' FOR UPDATE' : ''));
  const updateId = 'bcb-and-project-links-public-mdla';
  const applied = await query('SELECT id FROM portfolio_content_updates WHERE id=?',[updateId]);
  if (!applied.length) {
   const defaults = JSON.parse(content).projects;
   const links = new Map(defaults.filter(project => project.externalUrl).map(project => [project.id,project.externalUrl]));
   function updateProjects(value) {
    const document = JSON.parse(value);
    for (const project of document.projects) {
     if (links.has(project.id) && project.externalUrl === undefined) project.externalUrl = links.get(project.id);
    }
    const mdla = document.projects.find(project => project.id === 'allemagne');
    const publicMdla = defaults.find(project => project.id === 'allemagne');
    if (mdla) {
     mdla.images = publicMdla.images;
     delete mdla.loginImage;
     mdla.detail = mdla.detail.replace(' La capture de la vue d’ensemble présente des indicateurs de démonstration.','');
    }
    const newProjects = defaults.filter(project =>
     ['bcb','site-tpe'].includes(project.id) && !document.projects.some(existing => existing.id === project.id)
    );
    document.projects.unshift(...newProjects);
    return JSON.stringify(document);
   }
   const draft = updateProjects(row.draft);
   const published = updateProjects(row.published);
   if (draft !== JSON.stringify(JSON.parse(row.draft)) || published !== JSON.stringify(JSON.parse(row.published))) {
    await query('UPDATE portfolio SET draft=?,published=?,revision=revision+1,updated_at=?,published_at=? WHERE id=1',[draft,published,now,now]);
   }
   await query('INSERT INTO portfolio_content_updates (id) VALUES (?)',[updateId]);
  }
  const whatsappUpdateId = 'portfolio-whatsapp-76220970';
  const whatsappApplied = await query('SELECT id FROM portfolio_content_updates WHERE id=?',[whatsappUpdateId]);
  if (!whatsappApplied.length) {
   const [current] = await query('SELECT draft,published FROM portfolio WHERE id=1');
   function updateWhatsApp(value) {
    const document = JSON.parse(value);
    document.profile.whatsapp = '+226 76 22 09 70';
    return JSON.stringify(document);
   }
   await query('UPDATE portfolio SET draft=?,published=?,revision=revision+1,updated_at=?,published_at=? WHERE id=1',
    [updateWhatsApp(current.draft),updateWhatsApp(current.published),now,now]);
   await query('INSERT INTO portfolio_content_updates (id) VALUES (?)',[whatsappUpdateId]);
  }
  const coverUpdateId = 'site-tpe-hero-cover';
  const coverApplied = await query('SELECT id FROM portfolio_content_updates WHERE id=?',[coverUpdateId]);
  if (!coverApplied.length) {
   const [current] = await query('SELECT draft,published FROM portfolio WHERE id=1');
   const cover = '/images/site-tpe-hero.jpg';
   function updateCover(value) {
    const document = JSON.parse(value);
    const project = document.projects.find(item => item.id === 'site-tpe');
    if (!project || project.images?.[0] === cover) return value;
    project.images = [cover,...(project.images ?? []).filter(image => image !== cover)].slice(0,12);
    return JSON.stringify(document);
   }
   const draft = updateCover(current.draft);
   const published = updateCover(current.published);
   if (draft !== current.draft || published !== current.published) {
    await query('UPDATE portfolio SET draft=?,published=?,revision=revision+1,updated_at=?,published_at=? WHERE id=1',[draft,published,now,now]);
   }
   await query('INSERT INTO portfolio_content_updates (id) VALUES (?)',[coverUpdateId]);
  }
  const confidentialUpdateId = 'economat-confidential';
  const confidentialApplied = await query('SELECT id FROM portfolio_content_updates WHERE id=?',[confidentialUpdateId]);
  if (!confidentialApplied.length) {
   const [current] = await query('SELECT draft,published FROM portfolio WHERE id=1');
   function protectEconomat(value) {
    const document = JSON.parse(value);
    const project = document.projects.find(item => item.id === 'economat-uiux');
    if (!project) return value;
    project.confidential = true;
    for (const key of ['images','mobileImages','loginImage','externalUrl']) delete project[key];
    project.detail = project.detail.replace(' Les visuels présentés sont les maquettes UI/UX du projet.','');
    return JSON.stringify(document);
   }
   const draft = protectEconomat(current.draft);
   const published = protectEconomat(current.published);
   if (draft !== current.draft || published !== current.published) {
    await query('UPDATE portfolio SET draft=?,published=?,revision=revision+1,updated_at=?,published_at=? WHERE id=1',[draft,published,now,now]);
   }
   await query('INSERT INTO portfolio_content_updates (id) VALUES (?)',[confidentialUpdateId]);
  }
  await query('COMMIT');
 } catch (error) {
  await query('ROLLBACK');
  throw error;
 }
 if(!(await query('SELECT id FROM admin WHERE id=1'))[0]){
  if(remote&&!process.env.ADMIN_INITIAL_PASSWORD)throw new Error('ADMIN_INITIAL_PASSWORD is required to create the remote admin account.');
  const password=process.env.ADMIN_INITIAL_PASSWORD||randomBytes(24).toString('base64url');if(password.length<14)throw new Error('ADMIN_INITIAL_PASSWORD: minimum 14 characters.');
  const email=process.env.ADMIN_EMAIL||'bayalaaxison@gmail.com',salt=randomBytes(16).toString('hex'),hash=`${salt}:${scryptSync(password,salt,64).toString('hex')}`;
  await query('INSERT INTO admin(id,email,password_hash) VALUES(1,?,?) ON CONFLICT(id) DO NOTHING',[email,hash]);
  if(!process.env.ADMIN_INITIAL_PASSWORD)writeFileSync(path.join(process.env.DATA_DIR||'/app/data','admin-access.txt'),`Email : ${email}\nMot de passe : ${password}\n`,{mode:0o600});
  console.log('Administrator initialized. Credentials are never printed to logs.');
 }
 console.log(remote?'Neon database ready.':'Local database ready.');
}finally{await pool?.end();database?.close();}
