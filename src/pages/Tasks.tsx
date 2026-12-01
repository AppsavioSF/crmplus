/** The Tasks module: one board (or Cheque Collection) at a time, picked from the
 *  sidebar. The open view, the quick filter and an open task all live in the URL
 *  (?view=, ?f=, ?task=), so every link and notification is a plain link. */

import { useCallback, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { boardFor } from '../lib/taskBoards'
import { TASK_VIEWS } from '../lib/tasks'
import { TaskQueue } from './tasks/TaskQueue'
import { TaskDetail } from './tasks/TaskDetail'
import { ChequeQueue } from './tasks/ChequeQueue'
import '../styles/tasks-queue.css'

/** Views no longer shown in Tasks. An old link to one opens the first board instead. */
const HIDDEN_VIEWS = ['all', 'mine', 'rules', 'messages']

export default function Tasks() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const [refreshKey, setRefreshKey] = useState(0)

  const canManage = can('task.manage')
  const canCreate = canManage || can('task.work')
  // "+ New" in the header asks the open queue to open its own create form.
  const [createRequest, setCreateRequest] = useState(0)

  const views = useMemo(() => TASK_VIEWS.filter((v) => !HIDDEN_VIEWS.includes(v.key) && (!v.manage || canManage)), [canManage])
  const view = views.find((v) => v.key === params.get('view')) ?? views[0] ?? TASK_VIEWS[0]!
  const filter = params.get('f')
  const taskId = params.get('task')

  const changed = useCallback(() => setRefreshKey((k) => k + 1), [])

  const openTask = useCallback(
    (id: string) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set('task', id)
          return next
        },
        { replace: false },
      ),
    [setParams],
  )

  const closeTask = useCallback(
    () =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('task')
          return next
        },
        { replace: true },
      ),
    [setParams],
  )

  const listView = view.key !== 'cheques'
  const board = view.key === 'cheques' ? undefined : boardFor(view.key)

  return (
    <div className="tk-page">
      <header className="tk-head tk-head-row">
        {/* The open view's own name, read from ?view=, so it is right after a switch, a direct link or a refresh. */}
        <h1>{view.label}</h1>
        <div className="tk-head-actions">
          <Link to="/tasks/my" className="tk-head-link">
            Field view
          </Link>
          {canCreate && (
            <button className="btn primary" type="button" onClick={() => setCreateRequest((n) => n + 1)}>
              + {view.key === 'cheques' ? 'New cheque' : (board?.newLabel ?? 'New task')}
            </button>
          )}
        </div>
      </header>

      {taskId && <TaskDetail key={taskId} taskId={taskId} onClose={closeTask} onChanged={changed} />}

      <div className="tk-stack">
        {listView && (
          <TaskQueue
            view={view}
            filter={filter}
            refreshKey={refreshKey}
            onOpen={openTask}
            onChanged={changed}
            createRequest={createRequest}
          />
        )}
        {view.key === 'cheques' && <ChequeQueue createRequest={createRequest} />}
      </div>
    </div>
  )
}
