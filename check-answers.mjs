import {answer} from './service.mjs'
import {pool} from './db.mjs'
for(let [q,mode,persona] of [['报关起收重多少','查'],['下单75天没收到怎么办','查+润'],['YS开查UPS用什么模板','查'],['请稍等，我们会继续跟进。','润','cute'],['私人地址为什么不能买保价','查+润','judge'],['火星移民怎么申请','查']]){
try{let a=await answer({q,mode,persona});console.log(q,a.refs.map(r=>r.id),a.answer.slice(0,95))}catch(e){console.log(e.code||e.name)}
}
await pool.end()
