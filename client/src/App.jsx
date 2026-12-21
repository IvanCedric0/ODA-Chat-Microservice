import './App.css';
import Chat from './components/Chat';
import Backoffice from './components/Backoffice';

function App() {
  const view = new URLSearchParams(window.location.search).get('view');

  if (view === 'backoffice') {
    return <Backoffice />;
  }

  return <Chat />;
}

export default App;
