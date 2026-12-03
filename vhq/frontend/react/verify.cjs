const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createElement}=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {StatusBadge}=require('./dist/StatusBadge.js');
for(const [status,label] of Object.entries({ready:'جاهز',blocked:'موقوف',running:'قيد التنفيذ'})){
 test(status+' renders visible text and an exact state',()=>{
  const html=renderToStaticMarkup(createElement(StatusBadge,{status}));
  assert.ok(html.includes(label));
  assert.ok(html.includes('data-state="'+status+'"'));
  assert.ok(html.includes('role="status"'));
 });
}
test('direction and accessibility announcement',()=>{
 const html=renderToStaticMarkup(createElement(StatusBadge,{status:'running'}));
 assert.ok(html.includes('dir="rtl"'));
 assert.ok(html.includes('aria-live="polite"'));
});
