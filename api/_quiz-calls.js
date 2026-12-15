const crypto = require('crypto');
const calendar = 'https://cal.com/miaeliana/virtual-discovery-audit';
const workflows = new Set(['request-to-quote','field-notes-to-invoice','purchase-quote-comparison','shift-handoff','field-service-report','weekly-operations-report']);
const delays = {quiz_day2:2, quiz_day7:7};
const idFor = email => 'quiz-' + crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

function create({db, schedule, mail, sender, signature, stopped, claim}) {
  async function capture(body) {
    const email = String(body.email || '').trim().toLowerCase();
    if (body.consent !== true || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !workflows.has(body.workflow))
      throw Object.assign(new Error('Choose a workflow and enter your email to request reminders.'), {status:400});
    const id = idFor(email);
    if (!await claim('quiz-enroll:'+id,10)) throw Object.assign(new Error('Please try again in a moment.'),{status:429});
    let row = await db.getById('site_submissions',id);
    if (!row) row = await db.insert('site_submissions',{id,email,intent:'workflow_quiz_call',workflow:body.workflow,
      company:String(body.company || '').slice(0,253),message:String(body.brief || '').slice(0,1200),
      consent:true,consent_text:'Email me up to two reminders about booking my workflow call.',created_at:new Date().toISOString()});
    if (row.consent && !row.booked_at) {
      for (const [step,days] of Object.entries(delays)) await schedule(id,step,days*86400);
    }
    return {ok:true};
  }
  async function unsubscribe(id,sig) {
    if (!/^quiz-[a-f0-9]{64}$/.test(id) || sig !== signature(id)) throw Object.assign(new Error('Invalid unsubscribe link'),{status:400});
    await db.update('site_submissions',id,{consent:false,unsubscribed_at:new Date().toISOString()});
  }
  async function work(id,step) {
    const row = await db.getById('site_submissions',id);
    if (!delays[step] || !row || !row.consent || row.booked_at || row[step] || await stopped(row)) return;
    const unsub = 'https://admin.tmitechai.com/api/advantage?action=quiz_unsubscribe&id='+id+'&sig='+signature(id);
    const workbook = 'https://www.tmitechai.com/assets/workflow-kits/'+row.workflow+'.xlsx';
    const subject = step === 'quiz_day2' ? 'Want to walk through your workflow with TMI?' : 'One last invitation to review your workflow';
    const text = 'You asked for a reminder after the TMI workflow quiz. Bring one recent job to a 15-minute discovery call. We’ll look at where the handoff stalled and what your team could test first.\n\nChoose a time: '+calendar+'\nYour worksheet: '+workbook+'\n\nTMI Tech AI · Lafayette, Louisiana\nUnsubscribe: '+unsub;
    const sent = await mail.emails.send({from:await sender(),to:row.email,subject,text,
      headers:{'List-Unsubscribe':'<'+unsub+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}},{idempotencyKey:id+'/'+step});
    if (!sent.data?.id || sent.error) throw new Error('Workflow reminder delivery failed');
    await db.update('site_submissions',id,{[step]:new Date().toISOString()});
  }
  return {capture,work,unsubscribe};
}
module.exports = {create,idFor};
