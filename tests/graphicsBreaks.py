import subprocess,sys,os,re
root,out,part,parts=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4]); os.chdir(root)
P='src/core/placed/'
B=P+'graphicsStretch.bounded.test.ts'; U=P+'graphicsUse.test.ts'; W='src/core/orchestrator/wakes.words.crewmate.jobs.test.ts'; S='src/core/orchestrator/crewSteer.heavyRunOverAsk.test.ts'
G=P+'graphicsStretch.ts'; N=P+'macGraphics.ts'; M=P+'macGraphics.test.ts'
breaks=[
('a chip exactly 90% busy no longer counts',G,'busyFraction < FULL_CHIP','busyFraction <= FULL_CHIP',B),
('nobody has to be there',G,' || !someoneUsing)',')',B),
('exactly half of the use no longer counts',G,'runMs < chipMs * RUN_PART','runMs <= chipMs * RUN_PART',B),
('a run with any part of the use counts',G,'if (runMs < chipMs * RUN_PART) return undefined;','',B),
('told a reading early',G,'if (overMs < FILLS_GRAPHICS_MS) return undefined;','if (overMs < FILLS_GRAPHICS_MS - 10_000) return undefined;',B),
('time beside an unread reading counts',G,'!last.read || passed','passed',B),
('an unread reading ends the stretch',G,'return last && { ...last, read: false };','return undefined;',B),
('the run is credited for unread time',G,'return { ...last, at, read: true, times };','return { ...last, at, read: true };',B),
('a sleep counts as busy time',G,'!last.read || passed > RESOURCE_MAX_AGE_MS','!last.read',B),
('the saved name is not read after a restart',P+'graphicsRunNotice.ts','if (this.options.woken(run.taskId, once)) continue;','',B),
('the saved name is not read after a restart (saved inbox)',P+'graphicsRunNotice.ts','if (this.options.woken(run.taskId, once)) continue;','',U),
('an unread chip is shown as 0 for a task',P+'processResources.ts','if (graphics === undefined) graphicsUnknown.add(owner);','if (graphics === undefined) group.graphicsFraction ??= 0;',U),
('a share can pass the whole chip',P+'processResources.ts','Math.min(1, group.graphicsFraction)','group.graphicsFraction',U),
('an unread chip is shown as 0 on the meters',P+'resourceSampler.ts','...(busyFraction === undefined ? {} : { graphics: { busyFraction } })','graphics: { busyFraction: busyFraction ?? 0 }',U),
('a panel is not handed the figure','src/shared/resources.ts','...(graphics ? { graphics: { busyFraction: graphics.busyFraction } } : {}),','',U),
('the Use line leaves the share out','src/shared/resources.ts','[m.uiTaskResourceGraphics({ percent: fixed(share.graphicsFraction * 100, 0) })]','[]',U),
('a memory warning names graphics',P+'resourcePressure.ts','memoryUse(observation.processes)','observation.processes',U),
('the wake leaves out the moved command','src/core/orchestrator/jobWakes.ts','for a time they are likely away. If the person asked for it now, keep going. Say which in your next report. The app stopped nothing.${movedWords(facts)}','for a time they are likely away. If the person asked for it now, keep going. Say which in your next report. The app stopped nothing.',W),
('the waiting command is not moved first','src/core/orchestrator/crewSteer.ts','const moved = await moveWaitingCommands(this.core, taskId);','const moved = undefined;',S),
('the chip share can pass the whole',G,'Math.min(1, chipMs / overMs)','chipMs / overMs',U),
('a driver value of another type is read',N,'value && native.typeOf(value) === native.kinds[kind] ? value : undefined','value || undefined',M),
('a connection with no usage list reads as 0',N,'if (pid === undefined || spent === undefined) return undefined;\n      times.set(pid, (times.get(pid) ?? 0) + spent);','if (pid === undefined) return undefined;\n      times.set(pid, (times.get(pid) ?? 0) + (spent ?? 0));',M),
('a read value is not let go',N,'native.free(value);','',M),
]
log=open(out,'w')
def run(t):
    r=subprocess.run(['npx','vitest','run',t,'--maxWorkers=1'],capture_output=True,text=True,env={**{k:v for k,v in os.environ.items() if not k.startswith(('VITEST','GITHUB_','INFINITARY_'))},'FORCE_COLOR':'0','NO_COLOR':'1'}); return r.returncode,r.stdout+r.stderr
def say(s): print(s,flush=True); log.write(s+'\n'); log.flush()
for t in ((B,U,W,S,M) if part==0 else ()):
    c,o=run(t); say(f'unbroken {t}: exit {c} '+' '.join(re.findall(r'Tests .*',o))); 
    if c: say(o[-3000:])
for name,f,a,b,t in breaks[part::parts]:
    src=open(f).read(); n=src.count(a)
    if n!=1: say(f'NOT APPLIED ({n}) {name}'); continue
    open(f,'w').write(src.replace(a,b))
    try: c,o=run(t)
    finally: open(f,'w').write(src)
    fails=re.findall(r'(?:×|FAIL)\s+(.*)',o)[:2]
    say(f'{"caught" if c else "NOT CAUGHT"}: {name} [{t.split("/")[-1]}] '+' / '.join(fails)+' :: '+' '.join((re.findall(r'(?:AssertionError|Error): .*',o) or ['no error line'])[0].split())[:260])
