update cards set body=replace(body,'欢乐购物节 尽享双十一 ',''),title=replace(title,'欢乐购物节 尽享双十一 ','') where id like 'DOC-%' and body like '%欢乐购物节%' and owner is null;
update cards set hold='口径待确认' where id='DOC-0407';
update cards set hold='' where id in ('DOC-0018','DOC-0205') and body not ilike '%100kg%' and body not ilike '%150kg%';
