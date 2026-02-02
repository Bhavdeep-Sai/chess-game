import React from 'react';
import { getPieceSymbol } from '../utils/chess';

const Square = ({ 
  piece, 
  isLight, 
  isSelected, 
  isValidMove, 
  isCapture,
  isInCheck, 
  onClick, 
  row, 
  col,
  isLastMove = false
}) => {
  
  const getSquareClasses = () => {
    let classes = 'chess-square aspect-square flex items-center justify-center cursor-pointer relative ';
    
    // Base colors using CSS custom properties
    if (isLight) {
      classes += 'bg-chess-light ';
    } else {
      classes += 'bg-chess-dark ';
    }
    
    // State classes
    if (isSelected) {
      classes += 'selected ';
    }
    
    if (isValidMove && !piece) {
      classes += 'possible-move ';
    }
    
    if (isCapture || (isValidMove && piece)) {
      classes += 'capture-move ';
    }
    
    if (isInCheck) {
      classes += 'in-check ';
    }

    if (isLastMove) {
      classes += 'last-move ';
    }
    
    return classes;
  };

  const getSquareStyle = () => {
    return {
      backgroundColor: isLight ? '#EEEED2' : '#769656',
      width: '80px',
      height: '80px',
    };
  };

  return (
    <div 
      className={getSquareClasses()}
      style={getSquareStyle()}
      onClick={() => onClick(row, col)}
    >
      {/* Chess Piece */}
      {piece && (
        <span 
          className="chess-piece select-none"
          style={{
            fontSize: '60px',
            color: piece.color === 'white' ? '#FFFFFF' : '#000000',
            textShadow: piece.color === 'white' 
              ? '1px 1px 1px rgba(0,0,0,0.9), 1px 1px 1px rgba(0,0,0,0.7), 1px 1px 3px rgba(0,0,0,0.8)' 
              : 'none',
            filter: piece.color === 'black' ? 'brightness(0)' : 'none',
          }}
        >
          {getPieceSymbol(piece)}
        </span>
      )}
      
      {/* Move indicators are handled by CSS pseudo-elements */}
    </div>
  );
};

export default Square;
