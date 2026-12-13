import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { Async, PageHeader, Tabs, useQuery } from '../../components/ui'
import { loadCtx } from '../../lib/resources'
import Documents from './Documents'
import Prices from './Prices'
import FormsAdmin from './FormsAdmin'
import FormFill from './FormFill'
import { MyTraining, TrainingAdmin } from './Training'
import Library from './Library'
import type { DataCtx } from '../../lib/resources'

// Business Resources & Generator. Administrators generate and manage; everyone else sees what is shared with them.
export default function Resources({ mode }: { mode: 'staff' | 'agent' | 'client' }) {
  const { session, role } = useAuth(); const uid = session!.user.id
  const admin = role === 'super_admin' || role === 'admin'; const accountant = role === 'accountant'
  const [sp, setSp] = useSearchParams()
  const tabs = admin
    ? [{ id: 'brochures', label: 'Brochures' }, { id: 'prices', label: 'Price lists' }, { id: 'forms', label: 'Forms' }, { id: 'training', label: 'Training Centre' }, { id: 'mine', label: 'My forms and learning' }]
    : [{ id: 'library', label: 'Library' }, ...(accountant ? [{ id: 'prices', label: 'Prices' }] : []), { id: 'forms', label: 'Forms' }, { id: 'learning', label: 'My training' }]
  const tab = tabs.some((t) => t.id === sp.get('tab')) ? sp.get('tab')! : tabs[0].id
  const ctx = useQuery(loadCtx, [])
  return (<>
    <PageHeader title={mode === 'staff' ? 'Business Resources' : mode === 'agent' ? 'Resources, forms and training' : 'Resources and forms'} sub={admin ? 'Generate brochures and price lists from company data, build forms, and run training with assessments and certificates.' : 'Brochures, price lists, forms and training shared with you.'} />
    <Tabs value={tab} onChange={(id) => setSp({ tab: id })} tabs={mode === 'client' ? tabs.filter((t) => t.id !== 'learning') : tabs} />
    {tab === 'library' && <Library />}
    {tab === 'forms' && (admin ? <FormsAdmin uid={uid} /> : <FormFill />)}
    {tab === 'mine' && <div className="space-y-8"><FormFill /><div><h2 className="mb-2 font-semibold">My training</h2><MyTraining /></div></div>}
    {(tab === 'learning') && <MyTraining />}
    {tab === 'training' && <TrainingAdmin uid={uid} />}
    {(tab === 'brochures' || tab === 'prices') && <Async q={ctx}>{(c) => tab === 'brochures'
      ? <Documents kind="brochure" ctx={c} uid={uid} isAdmin={admin} reloadCtx={ctx.reload} />
      : <PriceTabs ctx={c} uid={uid} admin={admin} reload={ctx.reload} />}</Async>}
  </>)
}

function PriceTabs({ ctx, uid, admin, reload }: { ctx: DataCtx; uid: string; admin: boolean; reload: () => void }) {
  const [sub, setSub] = useState(admin ? 'lists' : 'items')
  return <>{admin && <Tabs value={sub} onChange={setSub} tabs={[{ id: 'lists', label: 'Price lists' }, { id: 'items', label: 'Prices' }]} />}
    {sub === 'lists' ? <Documents kind="price_list" ctx={ctx} uid={uid} isAdmin={admin} reloadCtx={reload} /> : <Prices isAdmin={admin} onChanged={reload} />}</>
}
