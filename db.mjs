import pg from 'pg'
export const pool=new pg.Pool({host:'127.0.0.1',port:5422,user:'postgres',database:'simple',password:process.env.POSTGRES_PASSWORD,max:5})
export const rows=async(q,v)=>(await pool.query(q,v)).rows
