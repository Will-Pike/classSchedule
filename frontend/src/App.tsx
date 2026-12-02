import { Navigate, Route, Routes } from 'react-router-dom'
import { ClassFormDialog } from './features/classForm/ClassFormDialog'
import { SchedulePage } from './features/schedule/SchedulePage'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/schedule" replace />} />
      <Route path="/schedule" element={<SchedulePage />}>
        {/* The form is layered over the schedule (modal on desktop, full screen on mobile). */}
        <Route path="new" element={<ClassFormDialog />} />
        <Route path=":id/edit" element={<ClassFormDialog />} />
      </Route>
      <Route path="*" element={<Navigate to="/schedule" replace />} />
    </Routes>
  )
}
