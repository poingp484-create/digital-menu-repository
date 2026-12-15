import { createRoot } from 'react-dom/client';
import '../styles/base.css';
import './pos.css';
import { PosApp } from './PosApp';

createRoot(document.getElementById('root')!).render(<PosApp />);
