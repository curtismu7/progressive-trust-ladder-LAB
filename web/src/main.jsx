import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import './top-menu/top-menu.css';
import './components/VerifyMark.css';
import './styles/standalone-ui.css';
import './components/JsonPane.css';
import './chat-agent/chat-agent.css';
import './styles.css';

createRoot(document.getElementById('root')).render(<App />);
