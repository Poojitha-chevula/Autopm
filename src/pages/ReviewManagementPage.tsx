import { useEffect, useState } from 'react'
import { Badge, Button, Card, Field, Input, PageHeader, Select } from '../components/ui'
import { useToast } from '../components/Toast'
import { refreshRemoteData, setState, useAppState, useSessionUser } from '../lib/store'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { uid } from '../lib/ids'
import type { ReviewAvailability, ReviewPanel, ReviewPanelFaculty, ReviewPanelProject, ReviewRound } from '../types'

/**
 * BUGFIX (per-faculty availability window): PRD §12 gives explicit tiered availability
 * examples — whole day, from the 2nd hour onward, half a day, at least one hour — which
 * only make sense if each faculty member's *own* window is recorded. The previous
 * `availability()` handler ignored all of that and saved the review round's own
 * `start`/`end` time for every faculty member it touched, so every "available" faculty
 * member ended up with the identical, round-wide window regardless of when they were
 * actually free. `AvailabilityTier` + `tierRange()` below let the coordinator pick a real
 * per-faculty tier (or a fully custom range) and compute that faculty's own
 * availableStart/availableEnd from it — the RPC and `faculty_availability` table already
 * supported a real per-row window; nothing in the UI ever offered one.
 */
type AvailabilityTier = 'full_day' | 'from_hour2' | 'half_am' | 'half_pm' | 'custom'

const TIER_LABELS: Record<AvailabilityTier, string> = {
  full_day: 'Whole day',
  from_hour2: 'From 2nd hour onward',
  half_am: 'Half day (first half)',
  half_pm: 'Half day (second half)',
  custom: 'Custom / at least 1 hour',
}

interface AvailabilityDraft {
  available: boolean
  tier: AvailabilityTier
  start: string
  end: string
}

function minutesOf(time?: string): number | null {
  if (!time) return null
  const [h, m] = time.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null
  return h * 60 + m
}

function timeOf(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)))
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** Derives a faculty member's own start/end for a given tier from the round's own
 *  start/end — this is what makes each row a real per-faculty window instead of a copy
 *  of the round's time for everyone. Falls back to the previous custom value when the
 *  round has no start/end set yet (so the field stays editable rather than blank). */
function tierRange(tier: AvailabilityTier, roundStart: string | undefined, roundEnd: string | undefined, fallback: { start: string; end: string }): { start: string; end: string } {
  const s = minutesOf(roundStart)
  const e = minutesOf(roundEnd)
  if (tier === 'full_day') return { start: roundStart ?? fallback.start, end: roundEnd ?? fallback.end }
  if (s == null || e == null || e <= s) return fallback
  if (tier === 'from_hour2') return { start: timeOf(s + 60), end: roundEnd ?? fallback.end }
  if (tier === 'half_am') return { start: roundStart ?? fallback.start, end: timeOf((s + e) / 2) }
  if (tier === 'half_pm') return { start: timeOf((s + e) / 2), end: roundEnd ?? fallback.end }
  return fallback
}

/**
 * Every other page in the app falls back to local in-memory state when Supabase isn't
 * configured (see isSupabaseConfigured checks in Modules.tsx / TeamFormationPage.tsx).
 * This page previously threw unconditionally instead. These are simplified, client-side
 * equivalents of the review-management RPCs, used only in local-demo mode.
 */
function localReviewCall(fn: string, args: Record<string, unknown>, user: { id: string } | null): string | undefined {
  let generatedRoundId: string | undefined
  setState((prev) => {
    const reviewRounds = prev.reviewRounds ?? []
    const reviewPanels = prev.reviewPanels ?? []
    const reviewPanelFaculty = prev.reviewPanelFaculty ?? []
    const reviewPanelProjects = prev.reviewPanelProjects ?? []
    const reviewAvailability = prev.reviewAvailability ?? []
    const reviewCriteria = prev.reviewCriteria ?? []

    if (fn === 'save_review_round') {
      const payload = args.payload as Record<string, unknown>
      const id = (payload.id as string) || uid('round')
      const round: ReviewRound = {
        id,
        departmentId: String(payload.departmentId),
        cycleId: String(payload.cycleId),
        projectType: payload.projectType as 'mini' | 'major',
        name: String(payload.name),
        reviewDate: String(payload.reviewDate),
        startTime: (payload.startTime as string) || undefined,
        endTime: (payload.endTime as string) || undefined,
        panelCount: Number(payload.panelCount),
        panelSize: Number(payload.panelSize),
        status: reviewRounds.find((r) => r.id === id)?.status ?? 'draft',
        createdBy: reviewRounds.find((r) => r.id === id)?.createdBy ?? user?.id ?? '',
      }
      generatedRoundId = id
      return { ...prev, reviewRounds: [...reviewRounds.filter((r) => r.id !== id), round] }
    }

    if (fn === 'save_review_availability') {
      const entries = args.entries as Array<{ facultyId: string; available: boolean; availableStart?: string; availableEnd?: string }>
      const roundId = String(args.round_id)
      const rest = reviewAvailability.filter((a) => a.reviewRoundId !== roundId)
      const next: ReviewAvailability[] = entries.map((entry) => ({
        id: uid('avail'), reviewRoundId: roundId, facultyId: entry.facultyId, available: entry.available,
        availableStart: entry.availableStart, availableEnd: entry.availableEnd,
      }))
      return { ...prev, reviewAvailability: [...rest, ...next] }
    }

    if (fn === 'replace_draft_review_panels') {
      const roundId = String(args.target_round_id)
      const payload = args.payload as { panels: Array<{ id: string; name: string; slotStart?: string; slotEnd?: string; facultyIds: string[] }> }
      const otherPanels = reviewPanels.filter((p) => p.reviewRoundId !== roundId)
      const keepPanelIds = new Set(otherPanels.map((p) => p.id))
      const newPanels: ReviewPanel[] = payload.panels.map((p) => ({ id: p.id, reviewRoundId: roundId, name: p.name, slotStart: p.slotStart, slotEnd: p.slotEnd, status: 'draft' }))
      const newPanelFaculty: ReviewPanelFaculty[] = payload.panels.flatMap((p) => p.facultyIds.map((facultyId) => ({ id: uid('pf'), panelId: p.id, facultyId })))
      return {
        ...prev,
        reviewPanels: [...otherPanels, ...newPanels],
        reviewPanelFaculty: [...reviewPanelFaculty.filter((x) => keepPanelIds.has(x.panelId)), ...newPanelFaculty],
        reviewPanelProjects: reviewPanelProjects.filter((x) => keepPanelIds.has(x.panelId)),
      }
    }

    if (fn === 'assign_review_panel_project') {
      const panelId = String(args.panel_id)
      const projectId = String(args.project_id)
      const project = prev.projects.find((p) => p.id === projectId)
      const entry: ReviewPanelProject = { id: uid('pp'), panelId, projectId, teamId: project?.teamId ?? '' }
      return { ...prev, reviewPanelProjects: [...reviewPanelProjects.filter((x) => x.projectId !== projectId), entry] }
    }

    if (fn === 'swap_review_panel_faculty' || fn === 'swap_review_panel_projects') {
      const firstId = String(args.first_assignment_id)
      const secondId = String(args.second_assignment_id)
      if (fn === 'swap_review_panel_faculty') {
        const first = reviewPanelFaculty.find((x) => x.id === firstId)
        const second = reviewPanelFaculty.find((x) => x.id === secondId)
        if (!first || !second) return prev
        return { ...prev, reviewPanelFaculty: reviewPanelFaculty.map((x) => x.id === firstId ? { ...x, panelId: second.panelId } : x.id === secondId ? { ...x, panelId: first.panelId } : x) }
      }
      const first = reviewPanelProjects.find((x) => x.id === firstId)
      const second = reviewPanelProjects.find((x) => x.id === secondId)
      if (!first || !second) return prev
      return { ...prev, reviewPanelProjects: reviewPanelProjects.map((x) => x.id === firstId ? { ...x, panelId: second.panelId } : x.id === secondId ? { ...x, panelId: first.panelId } : x) }
    }

    if (fn === 'replace_review_rubric') {
      const roundId = String(args.round_id)
      const criteria = args.criteria as Array<{ id: string; title: string; maxScore: number; weight: number }>
      const next = criteria.map((c, index) => ({ id: c.id || uid('crit'), reviewRoundId: roundId, title: c.title, maxScore: c.maxScore, weight: c.weight, position: index }))
      return { ...prev, reviewCriteria: [...reviewCriteria.filter((c) => c.reviewRoundId !== roundId), ...next] }
    }

    if (fn === 'transition_review') {
      const roundId = String(args.round_id)
      const nextStatus = String(args.next_status)
      return { ...prev, reviewRounds: reviewRounds.map((r) => r.id === roundId ? { ...r, status: nextStatus } : r) }
    }

    return prev
  })
  return generatedRoundId
}

export function ReviewManagementPage() {
  const state = useAppState(); const user = useSessionUser(); const toast = useToast()
  const [cycleId,setCycleId]=useState(''); const [type,setType]=useState<'mini'|'major'>('major'); const [name,setName]=useState('Review 1'); const [date,setDate]=useState(''); const [start,setStart]=useState(''); const [end,setEnd]=useState(''); const [count,setCount]=useState(1); const [panelSize,setPanelSize]=useState(2); const [roundId,setRoundId]=useState(''); const [projectByPanel,setProjectByPanel]=useState<Record<string,string>>({}); const [firstFaculty,setFirstFaculty]=useState(''); const [secondFaculty,setSecondFaculty]=useState(''); const [firstProject,setFirstProject]=useState(''); const [secondProject,setSecondProject]=useState(''); const [rubric,setRubric]=useState<Array<{id:string;title:string;maxScore:number;weight:number}>>([]); const [busy,setBusy]=useState(false)
  const [availabilityDraft,setAvailabilityDraft]=useState<Record<string,AvailabilityDraft>>({})
  const deptId=user?.departmentId ?? ''; const rounds=(state.reviewRounds??[]).filter(r=>r.departmentId===deptId); const round=rounds.find(r=>r.id===roundId); const panels=(state.reviewPanels??[]).filter(p=>p.reviewRoundId===roundId); const available=(state.reviewAvailability??[]).filter(a=>a.reviewRoundId===roundId&&a.available).map(a=>a.facultyId); const faculty=state.faculty.filter(f=>f.departmentId===deptId); const panelFaculty=(state.reviewPanelFaculty??[]).filter(x=>panels.some(p=>p.id===x.panelId)); const panelProjects=(state.reviewPanelProjects??[]).filter(x=>panels.some(p=>p.id===x.panelId)); const eligibleProjects=state.projects.filter(p=>p.departmentId===deptId&&p.cycleId===round?.cycleId&&p.type===round?.projectType); const projectName=(id:string)=>state.projects.find(p=>p.id===id)?.title??'Unknown project'
  useEffect(()=>{setRubric((state.reviewCriteria??[]).filter(c=>c.reviewRoundId===roundId).sort((a,b)=>a.position-b.position).map(c=>({id:c.id,title:c.title,maxScore:c.maxScore,weight:c.weight})))},[roundId,state.reviewCriteria])
  // BUGFIX: rebuild each faculty member's OWN availability draft (tier + start/end) from
  // whatever was actually saved for THIS round, whenever the selected round changes.
  // Keyed only on roundId (not on every state.reviewAvailability change) so in-progress
  // edits for other faculty aren't wiped out mid-edit by the refetch that follows each
  // save; switching rounds always reloads fresh from what's persisted for that round.
  useEffect(() => {
    setAvailabilityDraft(() => {
      const next: Record<string, AvailabilityDraft> = {}
      for (const f of faculty) {
        const existing = (state.reviewAvailability ?? []).find((a) => a.reviewRoundId === roundId && a.facultyId === f.id)
        if (existing) {
          next[f.id] = {
            available: existing.available,
            tier: 'custom',
            start: existing.availableStart ?? round?.startTime ?? '',
            end: existing.availableEnd ?? round?.endTime ?? '',
          }
        } else {
          next[f.id] = { available: false, tier: 'full_day', start: round?.startTime ?? '', end: round?.endTime ?? '' }
        }
      }
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundId])
  const call=async (fn:string,args:Record<string,unknown>)=>{if(isSupabaseConfigured){if(!supabase)throw new Error('Supabase is not available.');const {error}=await supabase.rpc(fn,args);if(error)throw error;await refreshRemoteData()}else{localReviewCall(fn,args,user)}}
  const save=async()=>{if(!deptId||!cycleId||!date)return toast.push('Select cycle and date','err');setBusy(true);try{if(isSupabaseConfigured){if(!supabase)throw new Error('Supabase is not available.');const {data,error}=await supabase.rpc('save_review_round',{payload:{id:roundId,departmentId:deptId,cycleId,projectType:type,name,reviewDate:date,startTime:start,endTime:end,panelCount:count,panelSize}});if(error)throw error;if(!data?.id)throw new Error('Supabase did not confirm the review');setRoundId(data.id);await refreshRemoteData()}else{const id=localReviewCall('save_review_round',{payload:{id:roundId,departmentId:deptId,cycleId,projectType:type,name,reviewDate:date,startTime:start,endTime:end,panelCount:count,panelSize}},user);if(id)setRoundId(id)};toast.push('Review saved')}catch(e){toast.push(e instanceof Error?e.message:'Save failed','err')}finally{setBusy(false)}}
  // BUGFIX: replaces the old per-checkbox `availability()` handler, which saved the
  // round's own `start`/`end` for every faculty member regardless of when they were
  // actually free. These three helpers edit each faculty member's own draft row
  // (available flag, tier, and — for 'custom' — a real per-faculty start/end), and
  // `saveAvailability()` below sends everyone's actual window in one call.
  const setFacultyAvailable=(facultyId:string,value:boolean)=>setAvailabilityDraft(prev=>({...prev,[facultyId]:{...prev[facultyId],available:value}}))
  const setFacultyTier=(facultyId:string,tier:AvailabilityTier)=>setAvailabilityDraft(prev=>{
    const current=prev[facultyId]
    const range=tier==='custom'?{start:current.start,end:current.end}:tierRange(tier,round?.startTime,round?.endTime,{start:current.start,end:current.end})
    return {...prev,[facultyId]:{...current,tier,start:range.start,end:range.end}}
  })
  const setFacultyCustomTime=(facultyId:string,field:'start'|'end',value:string)=>setAvailabilityDraft(prev=>({...prev,[facultyId]:{...prev[facultyId],tier:'custom',[field]:value}}))
  const saveAvailability=async()=>{
    const invalid=faculty.find(f=>{
      const d=availabilityDraft[f.id]
      if(!d?.available)return false
      const startMin=minutesOf(d.start); const endMin=minutesOf(d.end)
      return startMin===null||endMin===null||endMin<=startMin
    })
    if(invalid)return toast.push(`${state.users.find(u=>u.id===invalid.userId)?.name??invalid.employeeId} needs a valid start time before its end time`,'err')
    setBusy(true)
    try{
      const entries=faculty.map(f=>{const d=availabilityDraft[f.id];return {facultyId:f.id,available:d?.available??false,availableStart:d?.start||undefined,availableEnd:d?.end||undefined}})
      await call('save_review_availability',{round_id:roundId,entries})
      toast.push('Availability saved')
    }catch(e){toast.push(e instanceof Error?e.message:'Availability failed','err')}finally{setBusy(false)}
  }
  const generate=async()=>{try{if(!round)return;const eligible=faculty.filter(f=>available.includes(f.id));const size=round.panelSize;if(eligible.length<count*size)throw new Error('Not enough available faculty');const ps=Array.from({length:count},(_,i)=>({id:uid(),name:`Panel ${i+1}`,slotStart:start,slotEnd:end,facultyIds:eligible.slice(i*size,(i+1)*size).map(f=>f.id)}));await call('replace_draft_review_panels',{target_round_id:roundId,payload:{panels:ps}});toast.push('Panels generated')}catch(e){toast.push(e instanceof Error?e.message:'Generation failed','err')}}
  const assignProject=async(panelId:string)=>{const projectId=projectByPanel[panelId];if(!projectId)return;setBusy(true);try{await call('assign_review_panel_project',{panel_id:panelId,project_id:projectId});setProjectByPanel(prev=>({...prev,[panelId]:''}));toast.push('Project assigned')}catch(e){toast.push(e instanceof Error?e.message:'Assignment failed','err')}finally{setBusy(false)}}
  const swap=async(kind:'faculty'|'project')=>{const first=kind==='faculty'?firstFaculty:firstProject;const second=kind==='faculty'?secondFaculty:secondProject;if(!first||!second)return toast.push('Select two assignments','err');setBusy(true);try{await call(kind==='faculty'?'swap_review_panel_faculty':'swap_review_panel_projects',kind==='faculty'?{first_assignment_id:first,second_assignment_id:second}:{first_assignment_id:first,second_assignment_id:second});toast.push(`${kind==='faculty'?'Faculty':'Project'} assignments swapped`)}catch(e){toast.push(e instanceof Error?e.message:'Swap failed','err')}finally{setBusy(false)}}
  const updateCriterion=(index:number,key:'title'|'maxScore'|'weight',value:string)=>setRubric(prev=>prev.map((criterion,i)=>i===index?{...criterion,[key]:key==='title'?value:Number(value)}:criterion))
  const moveCriterion=(index:number,direction:-1|1)=>setRubric(prev=>{const next=[...prev];const target=index+direction;if(target<0||target>=next.length)return next;[next[index],next[target]]=[next[target],next[index]];return next})
  const saveRubric=async()=>{const titles=rubric.map(c=>c.title.trim().toLowerCase());if(!roundId||rubric.length===0)return toast.push('Add at least one rubric criterion','err');if(rubric.some(c=>!c.title.trim()||c.title.trim().length>160||!Number.isFinite(c.maxScore)||c.maxScore<=0||!Number.isFinite(c.weight)||c.weight<=0))return toast.push('Each criterion needs a title, a positive maximum score, and a positive weight','err');if(new Set(titles).size!==titles.length)return toast.push('Criterion titles must be unique','err');setBusy(true);try{await call('replace_review_rubric',{round_id:roundId,criteria:rubric.map(c=>({id:c.id,title:c.title.trim(),maxScore:c.maxScore,weight:c.weight}))});toast.push('Rubric saved')}catch(e){toast.push(e instanceof Error?e.message:'Rubric save failed','err')}finally{setBusy(false)}}
  return <div>
    <PageHeader title="Review Management" subtitle="Configure reviews, availability, panels, and assignments." />
    <Card>
      {rounds.length > 0 && <Field label="Existing review"><Select value={roundId} onChange={e=>{const r=rounds.find(x=>x.id===e.target.value);setRoundId(e.target.value);if(r){setCycleId(r.cycleId);setType(r.projectType);setName(r.name);setDate(r.reviewDate);setStart(r.startTime??'');setEnd(r.endTime??'');setCount(r.panelCount);setPanelSize(r.panelSize)}}}><option value="">New review</option>{rounds.map(r=><option key={r.id} value={r.id}>{r.name} · {r.reviewDate} · {r.status}</option>)}</Select></Field>}
      <div className="grid gap-3 md:grid-cols-3"><Field label="Cycle"><Select value={cycleId} onChange={e=>setCycleId(e.target.value)}><option value="">Select</option>{state.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field><Field label="Project type"><Select value={type} disabled={Boolean(roundId)} onChange={e=>setType(e.target.value as 'mini'|'major')}><option value="major">Major</option><option value="mini">Mini</option></Select></Field><Field label="Review name"><Input value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="Date"><Input type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="Start"><Input type="time" value={start} onChange={e=>setStart(e.target.value)}/></Field><Field label="End"><Input type="time" value={end} onChange={e=>setEnd(e.target.value)}/></Field><Field label="Panels"><Input type="number" min="1" value={count} onChange={e=>setCount(Math.max(1,Number(e.target.value)))}/></Field><Field label="Faculty per panel"><Input type="number" min="1" value={panelSize} onChange={e=>setPanelSize(Math.max(1,Number(e.target.value)))}/></Field></div>
      <Button className="mt-3" disabled={busy} onClick={()=>void save()}>Save draft configuration</Button>
    </Card>
    {roundId&&<><Card className="mt-4"><h3 className="font-semibold">Faculty availability</h3><p className="mt-1 text-sm text-ink-500">Each faculty member gets their own window — pick a tier or set a custom range, not the round's overall time for everyone.</p>{faculty.map(f=>{const draft=availabilityDraft[f.id]??{available:false,tier:'full_day' as AvailabilityTier,start:round?.startTime??'',end:round?.endTime??''};const locked=busy||round?.status!=='draft';return <div key={f.id} className="mt-3 grid gap-2 rounded-lg border border-line p-3 md:grid-cols-[1fr_10rem_7rem_7rem]"><label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={locked} checked={draft.available} onChange={e=>setFacultyAvailable(f.id,e.target.checked)}/>{state.users.find(u=>u.id===f.userId)?.name??f.employeeId}</label><Select disabled={locked||!draft.available} value={draft.tier} onChange={e=>setFacultyTier(f.id,e.target.value as AvailabilityTier)}>{(Object.keys(TIER_LABELS) as AvailabilityTier[]).map(t=><option key={t} value={t}>{TIER_LABELS[t]}</option>)}</Select><Input type="time" disabled={locked||!draft.available||draft.tier!=='custom'} value={draft.start} onChange={e=>setFacultyCustomTime(f.id,'start',e.target.value)}/><Input type="time" disabled={locked||!draft.available||draft.tier!=='custom'} value={draft.end} onChange={e=>setFacultyCustomTime(f.id,'end',e.target.value)}/></div>})}<div className="mt-3 flex gap-2"><Button variant="outline" disabled={busy||round?.status!=='draft'} onClick={()=>void saveAvailability()}>Save availability</Button><Button disabled={busy||round?.status!=='draft'} onClick={()=>void generate()}>Generate panels</Button></div></Card>
    <Card className="mt-4"><div className="flex items-center justify-between"><h3 className="font-semibold">Rubric criteria</h3><Badge>{rubric.length} criteria</Badge></div><p className="mt-1 text-sm text-ink-500">Scores use each criterion maximum; weights are retained for the review rubric.</p>{rubric.map((criterion,index)=><div key={criterion.id||`new-${index}`} className="mt-3 grid gap-2 rounded-lg border border-line p-3 md:grid-cols-[1fr_9rem_8rem_auto]"><Field label={`Criterion ${index+1}`}><Input disabled={busy||round?.status!=='draft'} value={criterion.title} onChange={e=>updateCriterion(index,'title',e.target.value)}/></Field><Field label="Maximum score"><Input type="number" min="0.01" step="0.01" disabled={busy||round?.status!=='draft'} value={criterion.maxScore} onChange={e=>updateCriterion(index,'maxScore',e.target.value)}/></Field><Field label="Weight"><Input type="number" min="0.01" step="0.01" disabled={busy||round?.status!=='draft'} value={criterion.weight} onChange={e=>updateCriterion(index,'weight',e.target.value)}/></Field>{round?.status==='draft'&&<div className="flex items-end gap-1"><Button variant="outline" disabled={busy||index===0} onClick={()=>moveCriterion(index,-1)}>↑</Button><Button variant="outline" disabled={busy||index===rubric.length-1} onClick={()=>moveCriterion(index,1)}>↓</Button><Button variant="danger" disabled={busy||rubric.length===1} onClick={()=>setRubric(prev=>prev.filter((_,i)=>i!==index))}>Delete</Button></div>}</div>)}{round?.status==='draft'&&<div className="mt-3 flex gap-2"><Button variant="outline" disabled={busy} onClick={()=>setRubric(prev=>[...prev,{id:'',title:'',maxScore:10,weight:1}])}>Add criterion</Button><Button disabled={busy} onClick={()=>void saveRubric()}>Save rubric</Button></div>}</Card>
    <div className="mt-4 grid gap-3 md:grid-cols-2">{panels.map(p=>{const assigned=panelProjects.filter(x=>x.panelId===p.id);const unassigned=eligibleProjects.filter(project=>!panelProjects.some(x=>x.projectId===project.id||x.teamId===project.teamId));return <Card key={p.id}><div className="flex justify-between"><b>{p.name}</b><Badge>{p.status}</Badge></div><p className="mt-1 text-xs text-ink-400">{p.slotStart??'—'} – {p.slotEnd??'—'}</p><div className="mt-2 text-sm font-medium">Faculty</div>{panelFaculty.filter(x=>x.panelId===p.id).map(x=><div key={x.id} className="text-sm">{state.users.find(u=>u.id===state.faculty.find(f=>f.id===x.facultyId)?.userId)?.name}</div>)}<div className="mt-3 text-sm font-medium">Projects</div>{assigned.map(x=><div key={x.id} className="text-sm">{projectName(x.projectId)}</div>)}{round?.status==='draft'&&<div className="mt-3 flex gap-2"><Select value={projectByPanel[p.id]??''} onChange={e=>setProjectByPanel(prev=>({...prev,[p.id]:e.target.value}))}><option value="">Assign project</option>{unassigned.map(project=><option key={project.id} value={project.id}>{project.title}</option>)}</Select><Button disabled={busy||!projectByPanel[p.id]} onClick={()=>void assignProject(p.id)}>Assign</Button></div>}</Card>})}</div>
    {round?.status==='draft'&&<Card className="mt-4"><h3 className="font-semibold">Swap assignments</h3><div className="mt-2 grid gap-3 md:grid-cols-2"><Field label="Faculty A"><Select value={firstFaculty} onChange={e=>setFirstFaculty(e.target.value)}><option value="">Select</option>{panelFaculty.map(x=><option key={x.id} value={x.id}>{panels.find(p=>p.id===x.panelId)?.name}: {state.users.find(u=>u.id===state.faculty.find(f=>f.id===x.facultyId)?.userId)?.name}</option>)}</Select></Field><Field label="Faculty B"><Select value={secondFaculty} onChange={e=>setSecondFaculty(e.target.value)}><option value="">Select</option>{panelFaculty.map(x=><option key={x.id} value={x.id}>{panels.find(p=>p.id===x.panelId)?.name}: {state.users.find(u=>u.id===state.faculty.find(f=>f.id===x.facultyId)?.userId)?.name}</option>)}</Select></Field></div><Button variant="outline" disabled={busy} onClick={()=>void swap('faculty')}>Swap faculty</Button><div className="mt-3 grid gap-3 md:grid-cols-2"><Field label="Project A"><Select value={firstProject} onChange={e=>setFirstProject(e.target.value)}><option value="">Select</option>{panelProjects.map(x=><option key={x.id} value={x.id}>{panels.find(p=>p.id===x.panelId)?.name}: {projectName(x.projectId)}</option>)}</Select></Field><Field label="Project B"><Select value={secondProject} onChange={e=>setSecondProject(e.target.value)}><option value="">Select</option>{panelProjects.map(x=><option key={x.id} value={x.id}>{panels.find(p=>p.id===x.panelId)?.name}: {projectName(x.projectId)}</option>)}</Select></Field></div><Button variant="outline" disabled={busy} onClick={()=>void swap('project')}>Swap projects</Button></Card>}
    <div className="mt-4 flex gap-2">{round?.status==='draft'&&<Button disabled={busy} onClick={()=>void call('transition_review',{round_id:roundId,next_status:'published'})}>Publish</Button>}{round?.status==='published'&&<Button variant="danger" disabled={busy} onClick={()=>void call('transition_review',{round_id:roundId,next_status:'locked'})}>Lock for evaluation</Button>}</div></>}</div>
}
