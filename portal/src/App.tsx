import type { ReactElement } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Banknote, Boxes, Megaphone, BarChart3, CalendarDays, HardDrive, Mail as MailIcon, MapPin, Sparkles, UserCheck, Video, Workflow, Briefcase, Handshake, Target, Upload, FileText, FolderKanban, Globe, GraduationCap, FileStack, Inbox, LayoutDashboard, MessageSquare, Settings, Users, UserRound } from 'lucide-react'
import ProtectedRoute from './auth/ProtectedRoute'
import { useAuth } from './auth/AuthContext'
import { homeFor, type Role } from './lib/roles'
import { useAreas } from './lib/hooks'
import Shell, { type NavItem } from './layouts/Shell'
import Login from './pages/auth/Login'
import Register from './pages/auth/Register'
import Forgot from './pages/auth/Forgot'
import Reset from './pages/auth/Reset'
import ClientDashboard from './pages/client/ClientDashboard'
import ClientProjects, { ProjectDetail } from './pages/client/ClientProjects'
import ClientDocuments from './pages/client/ClientDocuments'
import ClientPayments from './pages/client/ClientPayments'
import ClientProfile from './pages/client/ClientProfile'
import MessagesView from './components/Messages'
import { PageHeader } from './components/ui'
import AdminOverview from './pages/admin/AdminOverview'
import AdminClients, { ClientDetail } from './pages/admin/AdminClients'
import AdminProjects, { AdminProjectDetail } from './pages/admin/AdminProjects'
import AdminRequests from './pages/admin/AdminRequests'
import AdminDocuments from './pages/admin/AdminDocuments'
import AdminMessages from './pages/admin/AdminMessages'
import AdminFinance from './pages/admin/AdminFinance'
import AdminReports from './pages/admin/AdminReports'
import AdminSettings from './pages/admin/AdminSettings'
import AdminWebsite from './pages/admin/AdminWebsite'
import Resources from './pages/resources/Resources'
import AdminAgents, { AgentDetail } from './pages/admin/AdminAgents'
import FieldOps from './pages/staff/FieldOps'
import MyWork from './pages/staff/MyWork'
import HrAdmin from './pages/staff/HrAdmin'
import Drive from './pages/staff/Drive'
import Workflows from './pages/staff/Workflows'
import AiHub from './pages/staff/AiHub'
import CalendarPage from './pages/staff/CalendarPage'
import MailPage from './pages/staff/Mail'
import Meetings from './pages/staff/Meetings'
import Materials from './pages/staff/Materials'
import Accounts from './pages/staff/Accounts'
import Payroll from './pages/staff/Payroll'
import HrPeople from './pages/staff/HrPeople'
import { Calculator, Wallet, UsersRound } from 'lucide-react'
import AdminBroadcasts from './pages/admin/AdminBroadcasts'
import { AgentClientDetail, AgentClients, AgentCommission, AgentFiles, AgentLeads, AgentMessages, AgentOverview, AgentProfile, AgentProjects, AgentResources } from './pages/agent/Agent'

const CLIENT_NAV: NavItem[] = [
  { to: '/portal', label: 'Dashboard', icon: LayoutDashboard, end: true }, { to: '/portal/projects', label: 'My projects', icon: FolderKanban },
  { to: '/portal/documents', label: 'Documents', icon: FileText }, { to: '/portal/resources', label: 'Resources', icon: FileStack }, { to: '/portal/messages', label: 'Messages', icon: MessageSquare },
  { to: '/portal/payments', label: 'Payments', icon: Banknote }, { to: '/portal/profile', label: 'Profile', icon: UserRound },
]
const AGENT_NAV: NavItem[] = [
  { to: '/agent', label: 'Overview', icon: LayoutDashboard, end: true }, { to: '/agent/clients', label: 'My clients', icon: Users },
  { to: '/agent/projects', label: 'Projects', icon: FolderKanban }, { to: '/agent/files', label: 'Files', icon: Upload },
  { to: '/agent/leads', label: 'Leads', icon: Target }, { to: '/agent/resources', label: 'Resources', icon: FileText }, { to: '/agent/training', label: 'Forms & Training', icon: GraduationCap }, { to: '/agent/messages', label: 'Messages', icon: MessageSquare }, { to: '/agent/commission', label: 'Commission', icon: Banknote }, { to: '/agent/profile', label: 'Profile', icon: UserRound },
]
const ALL: Role[] = ['super_admin', 'admin', 'project_manager', 'accountant', 'support_officer']
const ADMIN_NAV: (NavItem & { roles: Role[] })[] = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true, roles: ALL },
  { to: '/admin/clients', label: 'Clients', icon: Users, roles: ['super_admin', 'admin', 'support_officer'] },
  { to: '/admin/agents', label: 'Agents', icon: Handshake, roles: ['super_admin', 'admin', 'accountant'] },
  { to: '/admin/projects', label: 'Projects', icon: FolderKanban, roles: ['super_admin', 'admin', 'project_manager', 'support_officer', 'accountant'] },
  { to: '/admin/requests', label: 'Requests', icon: Inbox, roles: ['super_admin', 'admin', 'support_officer'] },
  { to: '/admin/documents', label: 'Documents', icon: FileText, roles: ['super_admin', 'admin', 'project_manager', 'support_officer'] },
  { to: '/admin/messages', label: 'Messages', icon: MessageSquare, roles: ['super_admin', 'admin', 'project_manager', 'accountant', 'support_officer'] },
  { to: '/admin/finance', label: 'Finance', icon: Banknote, roles: ['super_admin', 'admin', 'accountant'] },
  { to: '/admin/accounts', label: 'Accounts', icon: Calculator, roles: ['super_admin', 'admin', 'accountant'] },
  { to: '/admin/payroll', label: 'Payroll', icon: Wallet, roles: ['super_admin', 'admin', 'accountant'] },
  { to: '/admin/reports', label: 'Reports', icon: BarChart3, roles: ALL },
  { to: '/admin/resources', label: 'Resources', icon: FileStack, roles: ALL },
  { to: '/admin/website', label: 'Website', icon: Globe, roles: ['super_admin', 'admin'] },
  { to: '/admin/field', label: 'Field work', icon: MapPin, roles: ALL },
  { to: '/admin/me', label: 'My workspace', icon: UserCheck, roles: ALL },
  { to: '/admin/hr', label: 'HR', icon: Briefcase, roles: ['super_admin', 'admin', 'project_manager'] },
  { to: '/admin/people', label: 'People & HR', icon: UsersRound, roles: ['super_admin', 'admin'] },
  { to: '/admin/drive', label: 'Drive', icon: HardDrive, roles: ALL },
  { to: '/admin/calendar', label: 'Calendar', icon: CalendarDays, roles: ALL },
  { to: '/admin/mail', label: 'Mail', icon: MailIcon, roles: ALL },
  { to: '/admin/meetings', label: 'Meetings', icon: Video, roles: ALL },
  { to: '/admin/materials', label: 'Materials', icon: Boxes, roles: ALL },
  { to: '/admin/broadcasts', label: 'Broadcasts', icon: Megaphone, roles: ['super_admin', 'admin'] },
  { to: '/admin/workflows', label: 'Workflows', icon: Workflow, roles: ['super_admin', 'admin'] },
  { to: '/admin/ai', label: 'AI', icon: Sparkles, roles: ALL },
  { to: '/admin/settings', label: 'Settings', icon: Settings, roles: ['super_admin', 'admin'] },
]

function Root() {
  const { loading, role } = useAuth()
  if (loading) return null
  return <Navigate to={homeFor(role)} replace />
}
const AREA_OF: Record<string, string> = { '/admin/clients': 'clients', '/admin/agents': 'agents', '/admin/requests': 'requests', '/admin/documents': 'documents', '/admin/finance': 'finance', '/admin/accounts': 'finance', '/admin/payroll': 'finance', '/admin/reports': 'reports' }
function AdminShell() {
  const { role } = useAuth(); const areas = useAreas()
  const nav = ADMIN_NAV.filter((n) => role && (AREA_OF[n.to] && areas ? areas.includes(AREA_OF[n.to]) : n.roles.includes(role)))
  return <Shell nav={nav} title={role === 'project_manager' ? 'Project management' : 'Administration'} base="/admin" />
}
// UX gate only: RLS is the real enforcement. Sends users to a page their role can open.
function Only({ roles, area, children }: { roles: Role[]; area?: string; children: ReactElement }) {
  const { role } = useAuth(); const areas = useAreas()
  if (area) return areas === null ? null : areas.includes(area) ? children : <Navigate to={homeFor(role)} replace />
  return role && roles.includes(role) ? children : <Navigate to={homeFor(role)} replace />
}
const only = (path: string) => ADMIN_NAV.find((n) => n.to === path)!.roles

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Root />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<Forgot />} />
      <Route path="/reset-password" element={<Reset />} />

      <Route element={<ProtectedRoute area="client" />}>
        <Route path="/portal" element={<Shell nav={CLIENT_NAV} title="Client Portal" base="/portal" profilePath="/portal/profile" />}>
          <Route index element={<ClientDashboard />} />
          <Route path="projects" element={<ClientProjects />} />
          <Route path="projects/:id" element={<ProjectDetail />} />
          <Route path="documents" element={<ClientDocuments />} />
          <Route path="resources" element={<Resources mode="client" />} />
          <Route path="messages" element={<><PageHeader title="Messages" sub="Chat with the EU-AFRIC team and your agent." /><MessagesView mode="client" /></>} />
          <Route path="payments" element={<ClientPayments />} />
          <Route path="profile" element={<ClientProfile />} />
        </Route>
      </Route>

      <Route element={<ProtectedRoute area="agent" />}>
        <Route path="/agent" element={<Shell nav={AGENT_NAV} title="Agent Portal" base="/agent" profilePath="/agent/profile" />}>
          <Route index element={<AgentOverview />} />
          <Route path="clients" element={<AgentClients />} />
          <Route path="clients/:id" element={<AgentClientDetail />} />
          <Route path="projects" element={<AgentProjects />} />
          <Route path="projects/:id" element={<ProjectDetail base="/agent" />} />
          <Route path="files" element={<AgentFiles />} />
          <Route path="leads" element={<AgentLeads />} />
          <Route path="resources" element={<AgentResources />} />
          <Route path="training" element={<Resources mode="agent" />} />
          <Route path="messages" element={<AgentMessages />} />
          <Route path="commission" element={<AgentCommission />} />
          <Route path="profile" element={<AgentProfile />} />
        </Route>
      </Route>

      <Route element={<ProtectedRoute area="staff" />}>
        <Route path="/admin" element={<AdminShell />}>
          <Route index element={<Only roles={only('/admin')}><AdminOverview /></Only>} />
          <Route path="clients" element={<Only roles={only('/admin/clients')} area="clients"><AdminClients /></Only>} />
          <Route path="clients/:id" element={<Only roles={only('/admin/clients')} area="clients"><ClientDetail /></Only>} />
          <Route path="agents" element={<Only roles={only('/admin/agents')} area="agents"><AdminAgents /></Only>} />
          <Route path="agents/:id" element={<Only roles={only('/admin/agents')} area="agents"><AgentDetail /></Only>} />
          <Route path="projects" element={<Only roles={only('/admin/projects')}><AdminProjects /></Only>} />
          <Route path="projects/:id" element={<Only roles={only('/admin/projects')}><AdminProjectDetail /></Only>} />
          <Route path="requests" element={<Only roles={only('/admin/requests')} area="requests"><AdminRequests /></Only>} />
          <Route path="documents" element={<Only roles={only('/admin/documents')} area="documents"><AdminDocuments /></Only>} />
          <Route path="messages" element={<Only roles={only('/admin/messages')}><AdminMessages /></Only>} />
          <Route path="finance" element={<Only roles={only('/admin/finance')} area="finance"><AdminFinance /></Only>} />
          <Route path="accounts" element={<Only roles={only('/admin/accounts')} area="finance"><Accounts /></Only>} />
          <Route path="payroll" element={<Only roles={only('/admin/payroll')} area="finance"><Payroll /></Only>} />
          <Route path="people" element={<Only roles={only('/admin/people')}><HrPeople /></Only>} />
          <Route path="reports" element={<Only roles={only('/admin/reports')} area="reports"><AdminReports /></Only>} />
          <Route path="resources" element={<Resources mode="staff" />} />
          <Route path="training" element={<Navigate to="/admin/resources?tab=training" replace />} />
          <Route path="website" element={<Only roles={only('/admin/website')}><AdminWebsite /></Only>} />
          <Route path="field" element={<Only roles={only('/admin/field')}><FieldOps /></Only>} />
          <Route path="me" element={<Only roles={only('/admin/me')}><MyWork /></Only>} />
          <Route path="hr" element={<Only roles={only('/admin/hr')}><HrAdmin /></Only>} />
          <Route path="drive" element={<Only roles={only('/admin/drive')}><Drive /></Only>} />
          <Route path="calendar" element={<Only roles={only('/admin/calendar')}><CalendarPage /></Only>} />
          <Route path="mail" element={<Only roles={only('/admin/mail')}><MailPage /></Only>} />
          <Route path="meetings" element={<Only roles={only('/admin/meetings')}><Meetings /></Only>} />
          <Route path="materials" element={<Only roles={only('/admin/materials')}><Materials /></Only>} />
          <Route path="broadcasts" element={<Only roles={only('/admin/broadcasts')}><AdminBroadcasts /></Only>} />
          <Route path="workflows" element={<Only roles={only('/admin/workflows')}><Workflows /></Only>} />
          <Route path="ai" element={<Only roles={only('/admin/ai')}><AiHub /></Only>} />
          <Route path="settings" element={<Only roles={only('/admin/settings')}><AdminSettings /></Only>} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
