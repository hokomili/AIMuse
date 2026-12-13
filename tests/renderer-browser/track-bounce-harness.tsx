import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject, AsyncJob, TransportState } from '@aimuse/core';
import { LeftBrowser, RightSidebar, type RightTab } from '../../src/renderer/Sidebars';
import { useJobActions } from '../../src/renderer/use-job-actions';
import { useProjectEntityCommands } from '../../src/renderer/use-project-entity-commands';
import { useProjectNameEditing } from '../../src/renderer/use-project-name-editing';
import type { TimelineSelection } from '../../src/common/contracts';
import '../../src/renderer/styles.css';
export type BounceUiState={project:AIMuseProject;jobs:AsyncJob[];transportStatus:TransportState['status']};
export type BounceUiSeed=BounceUiState&{sourceId:string;undefinedTrackFields?:{id:string;paths:string[][]}[]};
export type BounceUiHarness={
  get():BounceUiState&{selection:TimelineSelection;mounted:boolean;mode:string;actions:Record<string,number>};
  state(value:BounceUiState):void;project(value:AIMuseProject):void;jobs(value:AsyncJob[]):void;
  selection(value:TimelineSelection):void;mount(value:boolean):void;mode(value:'inspector'|'jobs'|'media'):void;
};
declare global{interface Window{__bounceUiSeed:BounceUiSeed;__bounceUiHarness:BounceUiHarness;__bounceUiGetState():Promise<BounceUiState>;}}
type RightProps=ComponentProps<typeof RightSidebar>;
type LeftProps=ComponentProps<typeof LeftBrowser>;
function Harness(){
  const[project,setProject]=useState(window.__bounceUiSeed.project),[jobs,setJobs]=useState(window.__bounceUiSeed.jobs),[transportStatus,setTransport]=useState(window.__bounceUiSeed.transportStatus);
  const[selection,setSelection]=useState<TimelineSelection>({trackIds:[window.__bounceUiSeed.sourceId],clipIds:[]}),[mounted,setMounted]=useState(true),[mode,setMode]=useState<'inspector'|'jobs'|'media'>('inspector');
  const actions=useRef<Record<string,number>>({refresh:0,apply:0,place:0,import:0,renderMain:0,notify:0});
  const latest=useRef({project,jobs,transportStatus,selection,mounted,mode});
  useLayoutEffect(()=>{latest.current={project,jobs,transportStatus,selection,mounted,mode};},[project,jobs,transportStatus,selection,mounted,mode]);
  const tabs=[{id:project.id,name:project.name,kind:project.kind,dirty:project.dirty,revision:project.revision}];
  const trackCommands=useProjectEntityCommands(project.id,Object.keys(project.tracks),'Track');
  const deviceCommands=useProjectEntityCommands(project.id,Object.keys(project.devices),'Device');
  const cueCommands=useProjectEntityCommands(project.id,Object.keys(project.assets),'Cue');
  const projectCommands=useProjectEntityCommands(project.id,[project.id],'Project');
  const apply=async()=>{actions.current.apply++;return false;};
  const projectNameEditing=useProjectNameEditing(project,tabs,projectCommands,apply);
  const state=(value:BounceUiState)=>{setProject(structuredClone(value.project));setJobs(structuredClone(value.jobs));setTransport(value.transportStatus);};
  const refresh=async()=>{actions.current.refresh++;state(await window.__bounceUiGetState());};
  const jobActions=useJobActions(jobs,refresh);
  useLayoutEffect(()=>{window.__bounceUiHarness={
    get:()=>structuredClone({...latest.current,actions:actions.current}),state,
    project:value=>setProject(structuredClone(value)),jobs:value=>setJobs(structuredClone(value)),selection:setSelection,mount:setMounted,mode:setMode,
  };},[]);
  const right:RightProps={
    project,projects:tabs,jobs,selection,transportStatus,mcp:{running:false,connectionMode:'stdio-bridge',sessions:[]},tab:mode==='jobs'?'jobs':'inspector',onTab:(tab:RightTab)=>setMode(tab==='jobs'?'jobs':'inspector'),
    projectNameEditing,trackCommands,deviceCommands,cueCommands,jobActions,onApply:apply,notify:()=>{actions.current.notify++;},
    markerInsertion:{}as RightProps['markerInsertion'],sectionInsertion:{}as RightProps['sectionInsertion'],agentStop:{busy:false,status:''}as RightProps['agentStop'],
    onCheckpoint:()=>undefined,checkpointPending:false,checkpointRestorePending:false,onRestoreCheckpoint:()=>undefined,onStopAgents:()=>undefined,onConnectAgent:()=>undefined,onBrowseDevices:()=>undefined,
  };
  const left:LeftProps={
    project,jobs,plugins:[],tab:'media',onTab:()=>undefined,onImport:()=>{actions.current.import++;},importingMedia:false,
    mediaRender:{busy:false,status:'',awaitingObservation:false}as LeftProps['mediaRender'],onRenderMedia:()=>{actions.current.renderMain++;},onShowRenderJobs:()=>setMode('jobs'),onRefreshRenderStatus:()=>undefined,
    onPlaceAsset:()=>{actions.current.place++;},placingMedia:false,audioPlacementStatus:'',placementHint:'Existing explicit placement action',
    onAddDevice:()=>undefined,creatingDevices:false,deviceCreationStatus:'',onScanPlugins:()=>undefined,onApply:apply,onCreateSfx:()=>undefined,creatingSfx:false,sfxCreationStatus:'',notify:()=>{actions.current.notify++;},
  };
  return <main className="bounce-ui-fixture">
    <style>{'html,body,#root{height:auto;min-height:100%;overflow:auto}.bounce-ui-fixture{padding:12px;max-width:1100px;margin:auto}.bounce-ui-panel{width:318px;max-width:100%;height:760px;margin-top:12px}.bounce-ui-panel>.right-sidebar,.bounce-ui-panel>.left-browser{width:100%;height:100%;position:static;min-width:0}.bounce-ui-fixture>button{margin:3px}'}</style>
    <h1>Reversible track bounce</h1>
    <p>Actual Inspector, Jobs and Media with an isolated service/producer. Bounded 318px panels and headless observations are separate from native acceptance.</p>
    <button type="button" onClick={()=>setMode('inspector')}>Show track Inspector</button>
    <button type="button" onClick={()=>setMode('jobs')}>Show bounce Jobs</button>
    <button type="button" onClick={()=>setMode('media')}>Show bounce Media</button>
    <button type="button" onClick={()=>void refresh()}>Refresh fixture workspace</button>
    {mounted&&<div className="bounce-ui-panel">{mode==='media'?<LeftBrowser {...left}/>:<RightSidebar {...right}/>}</div>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness/>);
