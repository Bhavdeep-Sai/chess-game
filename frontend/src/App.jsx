import React, { useState, useEffect } from 'react';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { useAuth } from './hooks/useAuth';
import WelcomePage from './components/WelcomePage';
import LoginForm from './components/auth/LoginForm';
import RegisterForm from './components/auth/RegisterForm';
import GameLobby from './components/GameLobby';
import MultiplayerChessBoard from './components/MultiplayerChessBoard';
import ChessBoard from './components/ChessBoard';
import socketService from './services/socket';

// Generate guest ID
const generateGuestId = () => 'guest_' + Math.random().toString(36).substr(2, 9);

// Main App Content Component
const AppContent = () => {
  // Core app state - proper workflow: welcome -> auth -> lobby -> game/practice
  const [appMode, setAppMode] = useState('welcome'); // 'welcome', 'auth', 'lobby', 'game', 'practice'
  const [authMode, setAuthMode] = useState('register'); // 'login', 'register'
  const [gameData, setGameData] = useState(null);
  const [guestData, setGuestData] = useState(null);
  const [socket, setSocket] = useState(null);
  
  const { isAuthenticated, clearError } = useAuth();

  // Update URL when appMode changes
  useEffect(() => {
    const currentPath = window.location.pathname;
    let newPath = '';
    
    switch (appMode) {
      case 'welcome':
        newPath = '/welcome';
        break;
      case 'auth':
        newPath = '/auth';
        break;
      case 'lobby':
        newPath = '/lobby';
        break;
      case 'practice':
        newPath = '/practice';
        break;
      case 'game':
        if (gameData?.roomId) {
          newPath = `/game/${gameData.roomId}`;
        }
        break;
      default:
        newPath = '/';
    }
    
    if (newPath && currentPath !== newPath) {
      console.log('Updating URL from', currentPath, 'to', newPath);
      window.history.pushState({}, '', newPath);
    }
  }, [appMode, gameData?.roomId]);

  // Update socket state when it changes
  useEffect(() => {
    const updateSocket = () => {
      const currentSocket = socketService.getSocket();
      if (currentSocket !== socket) {
        setSocket(currentSocket);
      }
    };

    // Initial check
    updateSocket();

    // Check periodically for socket changes
    const interval = setInterval(updateSocket, 100);

    return () => clearInterval(interval);
  }, [socket]);

  // Check for existing session on mount
  useEffect(() => {
    const checkExistingSession = () => {
      const existingGuestData = localStorage.getItem('guestData') || sessionStorage.getItem('guestData');
      
      if (isAuthenticated) {
        // User is logged in, skip welcome and go to lobby
        setAppMode('lobby');
        // Clear any guest data
        localStorage.removeItem('guestData');
        sessionStorage.removeItem('guestData');
        setGuestData(null);
        // Connect socket for authenticated user
        if (!socketService.getIsConnected()) {
          socketService.connect();
        }
      } else if (existingGuestData) {
        // Has guest session, skip welcome and auth, go to lobby
        try {
          const parsed = JSON.parse(existingGuestData);
          setGuestData(parsed);
          setAppMode('lobby');
          // Connect socket for guest
          if (!socketService.getIsConnected()) {
            socketService.connectAsGuest(parsed.id, parsed.username);
          }
        } catch (error) { // eslint-disable-line no-unused-vars
          // Invalid guest data, start fresh
          setAppMode('welcome');
        }
      } else {
        // No session, show welcome page
        setAppMode('welcome');
      }
    };

    checkExistingSession();
  }, [isAuthenticated]);

  // Welcome page handler
  const handleGetStarted = () => {
    setAppMode('auth');
    setAuthMode('register'); // Start with registration for new users
  };

  // Auth handlers
  const handleLoginSuccess = () => {
    // Clear guest data when logging in as real user
    localStorage.removeItem('guestData');
    sessionStorage.removeItem('guestData');
    setGuestData(null);
    // Connect socket for authenticated user
    if (!socketService.getIsConnected()) {
      socketService.connect();
    }
    setAppMode('lobby');
  };

  const handleRegisterSuccess = () => {
    // Clear guest data when registering as real user
    localStorage.removeItem('guestData');
    sessionStorage.removeItem('guestData');
    setGuestData(null);
    // Connect socket for authenticated user
    if (!socketService.getIsConnected()) {
      socketService.connect();
    }
    setAppMode('lobby');
  };

  const handlePlayAsGuest = () => {
    const existingGuestData = localStorage.getItem('guestData') || sessionStorage.getItem('guestData');
    
    let currentGuestData;
    if (existingGuestData) {
      try {
        const parsed = JSON.parse(existingGuestData);
        setGuestData(parsed);
        currentGuestData = parsed;
      } catch (error) { // eslint-disable-line no-unused-vars
        currentGuestData = createNewGuestData();
      }
    } else {
      currentGuestData = createNewGuestData();
    }
    
    // Connect socket for guest
    if (!socketService.getIsConnected()) {
      socketService.connectAsGuest(currentGuestData.id, currentGuestData.username);
    }
    
    setAppMode('lobby');
  };

  const createNewGuestData = () => {
    const guestUsername = `Guest${Math.floor(Math.random() * 10000)}`;
    const guestId = generateGuestId();
    
    const newGuestData = { 
      id: guestId, 
      username: guestUsername 
    };
    
    // Store in both storages
    localStorage.setItem('guestData', JSON.stringify(newGuestData));
    sessionStorage.setItem('guestData', JSON.stringify(newGuestData));
    setGuestData(newGuestData);
    
    return newGuestData;
  };

  // Game handlers - UPDATED FOR SOCKET-ONLY FLOW
  const handleCreateGame = (roomId, password = null) => {
    console.log(`[App] handleCreateGame called: roomId=${roomId}, hasPassword=${!!password}`);
    setGameData({ 
      roomId, 
      playerColor: 'white', // Creator is always white
      isGuest: !isAuthenticated,
      guestData: guestData,
      password: password // Store password for socket connection
    });
    setAppMode('game');
    // URL will be updated by useEffect to /game/{roomId}
  };

  const handleJoinGame = (roomId, playerColor = null, password = null) => {
    console.log(`[App] handleJoinGame called: roomId=${roomId}, playerColor=${playerColor}, hasPassword=${!!password}`);
    setGameData({ 
      roomId, 
      playerColor: playerColor || null, // Let socket determine color
      isGuest: !isAuthenticated,
      guestData: guestData,
      password: password // Store password for socket connection
    });
    setAppMode('game');
    // URL will be updated by useEffect to /game/{roomId}
  };

  const handlePlayPractice = () => {
    setAppMode('practice');
  };

  // Navigation handlers
  const handleBackToLobby = () => {
    // Clear game data immediately
    setGameData(null);
    
    // Set appMode to lobby immediately  
    setAppMode('lobby');
    
    // Update URL synchronously
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/lobby');
    }
  };

  const handleLogout = () => {
    // Clear all data
    setGuestData(null);
    setGameData(null);
    localStorage.removeItem('guestData');
    sessionStorage.removeItem('guestData');
    // Disconnect socket if connected
    if (socketService.getIsConnected()) {
      socketService.disconnect();
    }
    setAppMode('auth');
    setAuthMode('login');
  };

  // Auth mode switchers
  const handleSwitchToRegister = () => {
    clearError(); // Clear any login errors before showing register form
    setAuthMode('register');
  };
  const handleSwitchToLogin = () => {
    clearError(); // Clear any register errors before showing login form
    setAuthMode('login');
  };

  // Render the appropriate component based on app mode
  const renderContent = () => {
    switch (appMode) {
      case 'welcome':
        return <WelcomePage onGetStarted={handleGetStarted} />;
        
      case 'auth':
        if (authMode === 'login') {
          return (
            <div className="h-screen flex items-center justify-center p-4 bg-gray-900">
              <div>
                <LoginForm
                  onSuccess={handleLoginSuccess}
                  onSwitchToRegister={handleSwitchToRegister}
                  onPlayAsGuest={handlePlayAsGuest}
                />
              </div>
            </div>
          );
        } else {
          return (
            <div className="h-screen flex items-center justify-center p-4 bg-gray-900">
              <div>
                <RegisterForm
                  onSuccess={handleRegisterSuccess}
                  onSwitchToLogin={handleSwitchToLogin}
                />
              </div>
            </div>
          );
        }

      case 'lobby':
        return (
          <GameLobby
            onJoinGame={handleJoinGame}
            onCreateGame={handleCreateGame}
            onPlayPractice={handlePlayPractice}
            onLogout={handleLogout}
            isGuest={!isAuthenticated}
            guestData={guestData}
            socket={socket}
          />
        );

      case 'practice':
        return (
          <ChessBoard 
            onLeaveGame={handleBackToLobby}
            isGuest={!isAuthenticated}
            guestData={guestData}
          />
        );

      case 'game':
        if (!gameData) {
          // Fallback if game data is missing - navigate to lobby
          console.warn('Game data missing, redirecting to lobby');
          setTimeout(() => setAppMode('lobby'), 0);
          return (
            <div className="h-screen flex items-center justify-center bg-gray-900">
              <div className="text-center">
                <div className="animate-spin h-12 w-12 border-4 border-blue-500 border-t-transparent rounded-full mx-auto mb-4"></div>
                <p className="text-gray-300">Returning to lobby...</p>
              </div>
            </div>
          );
        }
        return (
          <MultiplayerChessBoard
            roomId={gameData.roomId}
            playerColor={gameData.playerColor}
            isGuest={gameData.isGuest}
            guestData={gameData.guestData}
            onLeaveGame={handleBackToLobby}
            socket={socket}
            password={gameData.password}
          />
        );

      default:
        return (
          <div className="h-screen flex items-center justify-center bg-gray-900">
            <div className="text-center">
              <div className="h-12 w-12 border-4 border-blue-500 border-t-transparent rounded-full mx-auto mb-4"></div>
              <p className="text-gray-300">Loading...</p>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="min-h-screen">
      <Toaster />
      {renderContent()}
    </div>
  );
};

// Main App Component with Providers
const App = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;