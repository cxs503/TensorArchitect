import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {WORKSPACE_VIEWS,workspaceArea,homePane,workspaceViewLabel,unifyLegacyHeaders} from '../../dist/core/project/workspace-navigation.js';
const root=new URL('../../',import.meta.url);
const plan=JSON.parse(readFileSync(new URL('docs/planning/platform-plan.json',root),'utf8'));
test('all registered root routes match the one authoritative planning area',()=>{
 assert.equal(plan.routes.length,16);
 for(const route of plan.routes){const page=route.path.split('/').pop();assert.equal(workspaceArea('/'+page+'?platformProject=P&project=M'),route.targetArea,page);assert.match(readFileSync(new URL('dist/'+page,root),'utf8'),/project-shell\.js/);}
});
test('all workspace view links stay in their declared area; deep links keep route identity',()=>{
 for(const [area,views] of Object.entries(WORKSPACE_VIEWS)){assert.ok(views.length);for(const [href,label] of views){assert.equal(workspaceArea(href),area,href);assert.equal(workspaceViewLabel(href),label,href);}}
 assert.equal(workspaceArea('/design-production.html?platformProject=P#production-review'),'review');
 assert.equal(workspaceArea('/design-production.html?platformProject=P#production-delivery'),'delivery');
 assert.equal(workspaceArea('/agent.html?id=RUN&platformProject=P'),'tasks');
 assert.equal(workspaceViewLabel('/agent.html?id=RUN'),'Agent 任务详情');
});
test('project overview, goal, history and assets select distinct home panes',()=>{
 for(const [url,pane] of [['/','overview'],['/index.html?platformProject=P','overview'],['/index.html?platformProject=P#agent-commission','goal'],['/#agent-runtime-check','goal'],['/#tasks','tasks'],['/#modules','assets'],['/bim.html',null]])assert.equal(homePane(url),pane,url);
});
test('chrome transformation hides only obsolete global headers and links, preserves editor tabs',()=>{
 const make=()=>({tagName:'HEADER',hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;}});
 const shell=make(),obsolete=make(),editor=make(),button={hidden:false},link={hidden:false},nav={attrs:{},setAttribute(k,v){this.attrs[k]=v;}};
 obsolete.querySelector=()=>null;editor.querySelector=()=>button;editor.querySelectorAll=q=>q==='nav'?[nav]:[link];
 unifyLegacyHeaders({body:{children:[shell,obsolete,editor,{tagName:'MAIN'}]}},shell);
 assert.equal(shell.hidden,false);assert.equal(obsolete.hidden,true);assert.equal(obsolete.dataset.projectLegacyChrome,'obsolete');assert.equal(editor.hidden,false);assert.equal(editor.dataset.projectLegacyChrome,'local');assert.equal(editor.attrs.role,'group');assert.equal(link.hidden,true);assert.equal(button.hidden,false);assert.equal(nav.attrs['aria-label'],'当前编辑工具的视图');
});
