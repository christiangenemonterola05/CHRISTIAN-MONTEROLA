import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, Sparkles, X } from 'lucide-react';
import { filterAndRankAccounts } from '../accounting/accountSearch';
import type { Account } from '../accounting/types';

interface SearchableAccountSelectProps {
  id?: string;
  ariaLabel?: string;
  accounts: Account[];
  value: string;
  onChange: (accountId: string) => void;
  placeholder?: string;
  allowEmptyLabel?: string;
  hintText?: string;
  recentAccountIds?: string[];
  compact?: boolean;
  className?: string;
  disabled?: boolean;
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUpward: boolean;
}

const TYPE_LABELS: Record<Account['type'], string> = {
  asset: 'Asset',
  liability: 'Payable',
  equity: 'Equity',
  revenue: 'Income',
  expense: 'Expense',
};

export const SearchableAccountSelect: React.FC<SearchableAccountSelectProps> = ({
  id,
  ariaLabel,
  accounts,
  value,
  onChange,
  placeholder = 'Type to search account...',
  allowEmptyLabel,
  hintText,
  recentAccountIds,
  compact = false,
  className = '',
  disabled = false,
}) => {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === value) ?? null,
    [accounts, value],
  );

  const displayLabel = selectedAccount
    ? `${selectedAccount.code} · ${selectedAccount.name}`
    : allowEmptyLabel && !value
    ? allowEmptyLabel
    : '';

  const ranked = useMemo(
    () =>
      filterAndRankAccounts(accounts, query, {
        hintText,
        recentAccountIds,
      }),
    [accounts, query, hintText, recentAccountIds],
  );

  const showEmptyRow = Boolean(
    allowEmptyLabel &&
      (!query.trim() || allowEmptyLabel.toLowerCase().includes(query.trim().toLowerCase())),
  );

  const totalOptions = (showEmptyRow ? 1 : 0) + ranked.accounts.length;

  const updatePosition = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const desiredWidth = Math.max(rect.width, 320);
    const maxLeft = Math.max(8, window.innerWidth - desiredWidth - 8);
    const left = Math.min(Math.max(8, rect.left), maxLeft);
    const maxHeight = Math.max(160, Math.min(280, openUpward ? spaceAbove : spaceBelow));

    setCoords({
      top: openUpward ? rect.top - 4 : rect.bottom + 4,
      left,
      width: Math.min(desiredWidth, window.innerWidth - 16),
      maxHeight,
      openUpward,
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const handleScrollOrResize = () => updatePosition();
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
      setQuery('');
    };
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, isOpen]);

  // Keep highlighted row scrolled into view when navigating with arrow keys
  useEffect(() => {
    if (!isOpen || !menuRef.current) return;
    const el = menuRef.current.querySelector(`[data-option-index="${activeIndex}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, isOpen]);

  const openDropdown = () => {
    if (disabled) return;
    if (!isOpen) {
      setIsOpen(true);
      setQuery('');
      setActiveIndex(0);
      updatePosition();
    }
  };

  const commitSelection = (nextId: string) => {
    onChange(nextId);
    setIsOpen(false);
    setQuery('');
    inputRef.current?.blur();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        setQuery('');
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        openDropdown();
        return;
      }
      if (totalOptions > 0) {
        setActiveIndex((prev) => (prev + 1) % totalOptions);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        openDropdown();
        return;
      }
      if (totalOptions > 0) {
        setActiveIndex((prev) => (prev - 1 + totalOptions) % totalOptions);
      }
      return;
    }

    if (e.key === 'Enter') {
      if (isOpen) {
        e.preventDefault();
        if (totalOptions === 0) return;
        if (showEmptyRow && activeIndex === 0) {
          commitSelection('');
          return;
        }
        const accIdx = showEmptyRow ? activeIndex - 1 : activeIndex;
        const target = ranked.accounts[accIdx];
        if (target) {
          commitSelection(target.id);
        }
      }
      return;
    }

    if (e.key === 'Tab' && isOpen) {
      setIsOpen(false);
      setQuery('');
    }
  };

  const textSize = compact ? 'text-xs' : 'text-sm';
  const py = compact ? 'py-2' : 'py-2';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        {isOpen && (
          <Search className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 pointer-events-none" />
        )}
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          autoComplete="off"
          disabled={disabled}
          value={isOpen ? query : displayLabel}
          placeholder={isOpen ? (displayLabel || placeholder) : placeholder}
          onFocus={() => openDropdown()}
          onClick={() => openDropdown()}
          onChange={(e) => {
            if (!isOpen) setIsOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          className={`w-full ${isOpen ? 'pl-8' : 'pl-3'} pr-8 ${py} ${textSize} bg-[#0A0E14] border rounded text-[#E6EDF3] placeholder:text-[#6E7681] focus:outline-none truncate transition-colors ${
            isOpen ? 'border-emerald-500' : 'border-[#242E3F] hover:border-[#334155]'
          } disabled:opacity-50`}
        />
        {isOpen && query ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Clear search"
            onMouseDown={(e) => {
              e.preventDefault();
              setQuery('');
              inputRef.current?.focus();
            }}
            className="absolute right-2 p-0.5 text-[#6E7681] hover:text-[#E6EDF3]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            tabIndex={-1}
            aria-label={isOpen ? 'Close account list' : 'Open account list'}
            onMouseDown={(e) => {
              e.preventDefault();
              if (disabled) return;
              if (isOpen) {
                setIsOpen(false);
                setQuery('');
                inputRef.current?.blur();
              } else {
                inputRef.current?.focus();
                openDropdown();
              }
            }}
            className="absolute right-2 p-0.5 text-[#6E7681] hover:text-[#E6EDF3]"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180 text-emerald-400' : ''}`}
            />
          </button>
        )}
      </div>

      {isOpen &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
              transform: coords.openUpward ? 'translateY(-100%)' : undefined,
            }}
            className="z-[70] bg-[#11161F] border border-[#2B374B] rounded-md shadow-2xl overflow-y-auto py-1"
          >
            {showEmptyRow && (
              <button
                type="button"
                role="option"
                aria-selected={value === ''}
                data-option-index={0}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitSelection('');
                }}
                onMouseEnter={() => setActiveIndex(0)}
                className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                  activeIndex === 0
                    ? 'bg-[#1B2638] text-[#E6EDF3]'
                    : 'text-[#C9D1D9] hover:bg-[#161E2B]'
                }`}
              >
                <span>{allowEmptyLabel}</span>
                {value === '' && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
              </button>
            )}

            {ranked.accounts.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#6E7681]">
                No accounts matching &ldquo;{query}&rdquo;
              </div>
            ) : (
              ranked.accounts.map((acc, idx) => {
                const optionIndex = showEmptyRow ? idx + 1 : idx;
                const isSelected = acc.id === value;
                const isHighlighted = activeIndex === optionIndex;
                const isRecommended = ranked.recommendedIds.has(acc.id);
                const isRecent = !isRecommended && ranked.recentIds.has(acc.id);

                return (
                  <button
                    key={acc.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-option-index={optionIndex}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commitSelection(acc.id);
                    }}
                    onMouseEnter={() => setActiveIndex(optionIndex)}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                      isHighlighted
                        ? 'bg-[#1B2638] text-[#E6EDF3]'
                        : 'text-[#C9D1D9] hover:bg-[#161E2B]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] text-[#8B949E] shrink-0">
                        {acc.code}
                      </span>
                      <span className="truncate font-medium">{acc.name}</span>
                      {isRecommended && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-400 shrink-0">
                          <Sparkles className="w-2.5 h-2.5" />
                          Suggested
                        </span>
                      )}
                      {isRecent && (
                        <span className="text-[10px] text-[#6E7681] shrink-0">Recent</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] text-[#6E7681]">
                        {TYPE_LABELS[acc.type]}
                      </span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>,
          document.body,
        )}
    </div>
  );
};
