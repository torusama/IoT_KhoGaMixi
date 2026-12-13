const fs=require('node:fs');
const path=require('node:path');
// Embedded source must not depend on the checkout line endings.
const readText=file=>fs.readFileSync(path.resolve(__dirname,file),'utf8').replace(/\r\n/g,'\n');
const model=readText('model.js').replace(/if \(typeof module !== 'undefined'\)[\s\S]*$/, '');
// Embed the same UMD core used by Node tests and the standalone geometry demo.
// Shadow module so Node-RED's widget compiler always takes the browser branch.
const geometry=readText('../../shared/geometry/spine2d.js');
const trends=readText('trends-panel.vue');
const trendsTemplate=trends.match(/<template>([\s\S]*)<\/template>\s*<script>/)[1];
const trendsScript=trends.match(/<script>([\s\S]*)<\/script>/)[1].replace('export default','return');
const trendsComponent='Object.assign((function(){'+trendsScript+'})(),{template:'+JSON.stringify(trendsTemplate)+'})';
// Bundle only local, pure CommonJS modules so Demo records the same statistics as History.
function bundleDemoRecorder() {
 const modules=new Map();
 function visit(file) {
  file=path.resolve(file);if(modules.has(file))return modules.get(file).id;
  const entry={id:modules.size,code:''};modules.set(file,entry);
  entry.code=readText(file).replace(/require\(['"]([^'"]+)['"]\)/g,(_,name)=>{
   if(!name.startsWith('.'))throw Error('Demo recorder must have local dependencies only');
   return 'require('+visit(path.resolve(path.dirname(file),name+(path.extname(name)?'':'.js')))+')';
  });return entry.id;
 }
 const entry=visit(path.resolve(__dirname,'../../backend/analytics/demo-session.js'));
 return '(function(){const modules={'+[...modules.values()].map(m=>m.id+':function(module,exports,require){'+m.code+'\n}').join(',')+'},cache={};function load(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](m,m.exports,load);}return cache[id].exports;}globalThis.DemoSession=load('+entry+').DemoSession;})();';
}
const apiClient=readText('../assets/js/posture-api.js').replace('export class PostureApi', 'class PostureApi');
const accountAdapter=readText('backend-adapter.js').replace("const { randomUUID } = require('node:crypto');", 'const randomUUID = () => globalThis.crypto.randomUUID();')
  .split('\nfunction createBackendDashboard(')[0];
const liveClient=require('./live-client').LiveClient.toString().replace(/\r\n/g,'\n');
const accountClient='(function(){'+apiClient+'\n'+accountAdapter+'\n'+liveClient+'\nreturn {PostureApi, BackendDashboard, LiveClient};})()';
// FlowFuse reads methods from the top-level component instead of applying Vue mixins.
const accountMethods=Object.values(require('./account-widget')).map(method=>method.toString().replace(/\r\n/g,'\n')).join(',\n')
  .replace('/* ACCOUNT_CLIENT */',()=>accountClient);
const widget=readText('widget.vue').replace('/* ACCOUNT_METHODS */',()=>accountMethods).replace('/* F04_COMPONENT */',trendsComponent).replace('/* F04_DEMO_CORE */',bundleDemoRecorder()).replace('/* F02.1_CORE */',
  '(function(){const module=undefined;\n'+geometry+'\n})();').replace('/* POSTURE_VIEW_CORE */',
  '(function(){const module=undefined;\n'+readText('view-math.js')+'\n})();');
const fonts=[['BeVietnamPro-Regular.ttf',400],['BeVietnamPro-SemiBold.ttf',600]].map(([file,weight])=>`@font-face{font-family:'Be Vietnam Pro';font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/ttf;base64,${fs.readFileSync(path.join(__dirname,'fonts',file)).toString('base64')}) format('truetype');}`).join('\n');
const styles=fonts+'\n'+readText('styles.css')+'\n'+readText('trends.css');
const nodes=[
{id:'f062',type:'tab',label:'F06.2 Smart Posture frontend',disabled:false,info:'Isolated demo and explicit F06.1 integration links.'},
{id:'base062',type:'ui-base',name:'Smart Posture Tracker',path:'/spt',appIcon:'',includeClientData:true,acceptsClientConfig:['ui-control','ui-notification'],showPathInSidebar:false,headerContent:'dashboard',navigationStyle:'fixed',titleBarStyle:'default'},
{id:'theme062',type:'ui-theme',name:'SPT',colors:{surface:'#ffffff',primary:'#34735e',bgPage:'#f5f7f4',groupBg:'#f5f7f4',groupOutline:'#f5f7f4'},sizes:{density:'default',pagePadding:'12px',groupGap:'12px',groupBorderRadius:'12px',widgetGap:'12px'}},
{id:'style062',type:'ui-template',z:'f062',group:'',page:'',ui:'base062',name:'SPT shared typography and theme',format:styles,templateScope:'site:style',storeOutMessages:false,passthru:false,resendOnRefresh:false,x:430,y:380,wires:[[]]},
{id:'tick062',type:'inject',z:'f062',name:'One second / demo tick',props:[{p:'payload'}],repeat:'1',once:true,onceDelay:0.2,payload:'{"kind":"tick"}',payloadType:'json',x:150,y:100,wires:[['state062']]},
{id:'in062',type:'link in',z:'f062',name:'F06.1 normalized events and ACK',links:[],x:105,y:180,wires:[['state062']]},
{id:'state062',type:'function',z:'f062',name:'Frontend state, command correlation and demo',func:model+"\nif (global.get('accountMode')) return [{payload:{mode:'account'}},null];\nconst mode = (env.get('SPT_MODE') || 'production').toLowerCase();\nif (mode === 'connected') return [{payload:await global.get('connectedDashboard').handle(msg.payload)},null];\nconst r=step(flow.get('sptFrontendState'),msg.payload,Date.now(),mode === 'demo' ? 'production' : mode);\nflow.set('sptFrontendState',r.state);\nreturn [{payload:r.state},r.emit.map(payload=>({payload}))];",outputs:2,noerr:0,initialize:'',finalize:'',libs:[],x:440,y:120,wires:[['u0','u2'],['out062']]},
{id:'out062',type:'link out',z:'f062',name:'F06.1 command adapter OUT',mode:'link',links:[],x:765,y:180,wires:[]}
];
// Preserve existing page IDs; Tracking and Trends are embedded in Dashboard.
[[0,'Dashboard','Tổng quan','view-dashboard'],[2,'History','Nhật ký','history'],[4,'Settings','Cài đặt','cog'],[5,'Demo','Demo','cube-outline']].forEach(([i,name,pageTitle,icon],order)=>{
 nodes.push({id:'p'+i,type:'ui-page',name:pageTitle,ui:'base062',path:'/'+name.toLowerCase(),icon,layout:'grid',theme:'theme062',breakpoints:[{name:'Default',px:'0',cols:'12'},{name:'Tablet',px:'576',cols:'12'},{name:'Desktop',px:'1024',cols:'12'}],order:order+1,className:'',visible:true,disabled:false});
 nodes.push({id:'g'+i,type:'ui-group',name,page:'p'+i,width:'12',height:'0',order:1,showTitle:false,className:'',visible:true,disabled:false,groupType:'default'});
 nodes.push({id:'u'+i,type:'ui-template',z:'f062',group:'g'+i,page:'',ui:'',name:'F06.2 '+name,order:1,width:12,height:0,head:'',format:widget.replace('PAGE_NAME',JSON.stringify(name)),storeOutMessages:true,passthru:false,resendOnRefresh:true,templateScope:'local',className:'',x:825,y:80+i*55,wires:[['state062']]});
});
nodes.find(node=>node.id==='state062').wires[0].push('u4','u5');
if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, 'flows_spt_frontend.json'), JSON.stringify(nodes, null, 2) + '\n');
}
module.exports = nodes;
