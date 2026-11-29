import { Hono } from 'hono';
import type { AppEnv } from './types';
import { asData,apiId,now,fail,requirePermission } from './types';
const media=new Hono<AppEnv>();
const types:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
media.post('/media',async c=>{
 const p=requirePermission(c,'catalog:write');
 if(!c.env.MEDIA)fail('STORAGE_UNAVAILABLE','Media storage has not been configured.',503);
 const mime=c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase()??'';
 const extension=types[mime];
 if(!extension)fail('INVALID_MEDIA_TYPE','Use PNG, JPEG or WebP.',422);
 const length=Number(c.req.header('content-length')??0);
 if(length>2*1024*1024)fail('FILE_TOO_LARGE','Maximum image size is 2 MB.',422);
 const raw=await c.req.arrayBuffer();
 if(raw.byteLength===0||raw.byteLength>2*1024*1024)fail('INVALID_MEDIA_SIZE','Image must be between 1 byte and 2 MB.',422);
 const bytes=new Uint8Array(raw);
 // Reject malformed files before storing. Magic checks are not a full image decoder.
 const valid=mime==='image/png' ? bytes.length>=8&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71 :
  mime==='image/jpeg' ? bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255 :
  bytes.length>=12&&new TextDecoder().decode(bytes.slice(0,4))==='RIFF'&&new TextDecoder().decode(bytes.slice(8,12))==='WEBP';
 if(!valid)fail('INVALID_MEDIA_FORMAT','File header does not match image type.',422);
 const id=apiId(),key=p.organizationId+'/'+id+'.'+extension;
 const digest=await crypto.subtle.digest('SHA-256',raw);
 const checksum=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
 await c.env.MEDIA!.put(key,raw,{httpMetadata:{contentType:mime},customMetadata:{org:p.organizationId}});
 try{
  await c.env.DB.prepare('INSERT INTO media_assets(id,organization_id,object_key,content_type,byte_size,checksum,uploaded_by,created_at) VALUES(?,?,?,?,?,?,?,?)')
   .bind(id,p.organizationId,key,mime,bytes.byteLength,checksum,p.userId,now()).run();
 }catch(error){await c.env.MEDIA!.delete(key);throw error;}
 return c.json(asData({id,mimeType:mime,size:bytes.byteLength,url:'/api/v1/media/'+id}),201);
});
media.get('/media/:id',async c=>{
 const p=requirePermission(c,'catalog:read');
 const row=await c.env.DB.prepare('SELECT object_key AS objectKey,content_type AS contentType FROM media_assets WHERE id=? AND organization_id=?')
  .bind(c.req.param('id'),p.organizationId).first<{objectKey:string;contentType:string}>();
 if(!row)fail('NOT_FOUND','Media not found.',404);
 if(!c.env.MEDIA)fail('STORAGE_UNAVAILABLE','Media storage has not been configured.',503);
 const file=await c.env.MEDIA.get(row.objectKey);
 if(!file)fail('NOT_FOUND','Media object missing.',404);
 return new Response(file.body,{headers:{'Content-Type':row.contentType,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'}});
});
export default media;
