import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { ElderApp } from './elder/ElderApp.tsx';
import { CaregiverApp } from './caregiver/CaregiverApp.tsx';
import { Home } from './Home.tsx';
import { AdminApp } from './admin/AdminApp.tsx';

const path = window.location.pathname;
const page = path.startsWith('/elder') ? <ElderApp />
  : path.startsWith('/caregiver') ? <CaregiverApp />
  : path.startsWith('/admin') ? <AdminApp />
  : <Home />;

createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
