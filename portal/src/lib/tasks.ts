export const TASK_STATUSES = ['todo', 'in_progress', 'completed', 'cancelled']
export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent']
export type Task = {
  id: string; title: string; description: string | null; status: string; priority: string; due_date: string | null
  project_id: string | null; assignee_id: string | null; created_by: string | null; created_at: string
}
export const isOpen = (t: { status: string }) => t.status === 'todo' || t.status === 'in_progress'
// due_date is a plain calendar date; compare with today's local date
export const isOverdue = (t: { status: string; due_date: string | null }) => isOpen(t) && !!t.due_date && t.due_date < new Date().toLocaleDateString('en-CA')
