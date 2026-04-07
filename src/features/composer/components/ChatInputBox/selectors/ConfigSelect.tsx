import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Switch } from 'antd';
import { Claude, Gemini } from '@lobehub/icons';
import { AgentIcon } from '../../../../../components/AgentIcon';
import openaiColorIcon from '../../../../../assets/model-icons/openai.svg';
import { AVAILABLE_PROVIDERS } from '../types';
import { agentProvider, CREATE_NEW_AGENT_ID, EMPTY_STATE_ID, type AgentItem } from '../providers/agentProvider';
import type { AccountRateLimitsInfo, CodexSpeedMode, ProviderId, SelectedAgent } from '../types';
import { formatRelativeTime } from '../../../../../utils/time';

interface ConfigSelectProps {
  currentProvider: string;
  onProviderChange: (providerId: string) => void;
  providerAvailability?: Partial<Record<ProviderId, boolean>>;
  providerVersions?: Partial<Record<ProviderId, string | null>>;
  alwaysThinkingEnabled?: boolean;
  onToggleThinking?: (enabled: boolean) => void;
  streamingEnabled?: boolean;
  onStreamingEnabledChange?: (enabled: boolean) => void;
  accountRateLimits?: AccountRateLimitsInfo | null;
  usageShowRemaining?: boolean;
  onRefreshAccountRateLimits?: () => Promise<void> | void;
  selectedCollaborationModeId?: string | null;
  onSelectCollaborationMode?: (id: string | null) => void;
  codexSpeedMode?: CodexSpeedMode;
  onCodexSpeedModeChange?: (mode: Exclude<CodexSpeedMode, 'unknown'>) => void;
  onCodexReviewQuickStart?: () => void;
  selectedAgent?: SelectedAgent | null;
  onAgentSelect?: (agent: SelectedAgent) => void;
  onOpenAgentSettings?: () => void;
}

/**
 * Provider Icon Component
 */
const ProviderIcon = ({ providerId, size = 16 }: { providerId: string; size?: number }) => {
  const imgStyle = { width: size, height: size, flexShrink: 0 } as const;
  switch (providerId) {
    case 'claude':
      return <Claude.Color size={size} />;
    case 'codex':
      return <img src={openaiColorIcon} alt="OpenAI" style={imgStyle} aria-hidden />;
    case 'gemini':
      return <Gemini.Color size={size} />;
    case 'opencode':
      return (
        <svg viewBox="0 0 24 24" fill="none" style={{ ...imgStyle, color: '#6366f1' }} aria-hidden>
          <rect x="3.2" y="4.2" width="17.6" height="15.6" rx="2.3" stroke="currentColor" strokeWidth="1.6" />
          <path d="m9.4 9.2-2.3 2.4 2.3 2.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M12.3 14.2h4.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    default:
      return <Claude.Color size={size} />;
  }
};

/**
 * ConfigSelect - Combined Configuration Selector
 * Contains CLI Tool Selection and Thinking Switch
 */
export const ConfigSelect = ({
  currentProvider: providerId,
  onProviderChange,
  providerAvailability,
  providerVersions,
  alwaysThinkingEnabled,
  onToggleThinking,
  streamingEnabled,
  onStreamingEnabledChange,
  accountRateLimits,
  usageShowRemaining = false,
  onRefreshAccountRateLimits,
  selectedCollaborationModeId,
  onSelectCollaborationMode,
  codexSpeedMode = 'unknown',
  onCodexSpeedModeChange,
  onCodexReviewQuickStart,
  selectedAgent,
  onAgentSelect,
  onOpenAgentSettings,
}: ConfigSelectProps) => {
  const USAGE_REFRESH_TIMEOUT_MS = 10_000;
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [activeSubmenu, setActiveSubmenu] = useState<'none' | 'provider' | 'agent' | 'usage' | 'speed'>('none');
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [agentItems, setAgentItems] = useState<AgentItem[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const [usageLoading, setUsageLoading] = useState(false);
  const [dropdownStyle, setDropdownStyle] = useState<CSSProperties>({});
  const [submenuStyle, setSubmenuStyle] = useState<CSSProperties>({});
  
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const submenuTriggerRef = useRef<HTMLDivElement>(null);
  const agentAbortControllerRef = useRef<AbortController | null>(null);
  const usageLoadingRef = useRef(false);

  const providers = AVAILABLE_PROVIDERS.map((provider) => ({
    ...provider,
    enabled: providerAvailability?.[provider.id] ?? provider.enabled,
    version: providerVersions?.[provider.id] ?? null,
  }));
  const currentProviderInfo =
    providers.find((p) => p.id === providerId) ??
    providers[0] ?? {
      id: providerId,
      label: providerId,
      enabled: true,
      version: null,
    };
  const isCodexProvider = providerId === 'codex';
  const isClaudeProvider = providerId === 'claude';
  const supportsReviewQuickAction = isCodexProvider || isClaudeProvider;
  const isPlanModeEnabled = (selectedCollaborationModeId ?? 'code') === 'plan';

  const handlePlanModeToggle = useCallback(
    (enabled: boolean) => {
      if (!onSelectCollaborationMode) {
        return;
      }
      onSelectCollaborationMode(enabled ? 'plan' : 'code');
    },
    [onSelectCollaborationMode],
  );

  const resolveUsagePercent = useCallback(
    (usedPercent: number | null | undefined): number | null => {
      if (typeof usedPercent !== 'number' || Number.isNaN(usedPercent)) {
        return null;
      }
      const clamped = Math.max(0, Math.min(100, Math.round(usedPercent)));
      return usageShowRemaining ? 100 - clamped : clamped;
    },
    [usageShowRemaining],
  );

  const formatUsageReset = useCallback(
    (value: number | null | undefined, labelKey: 'usage.sessionReset' | 'usage.weeklyReset') => {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null;
      }
      const resetMs = value > 1_000_000_000_000 ? value : value * 1000;
      return `${t(labelKey)} ${formatRelativeTime(resetMs)}`;
    },
    [t],
  );

  const usageSnapshot = useMemo(() => {
    const sessionPercent = resolveUsagePercent(accountRateLimits?.primary?.usedPercent);
    const weeklyPercent = resolveUsagePercent(accountRateLimits?.secondary?.usedPercent);
    return {
      sessionPercent,
      weeklyPercent,
      showWeekly: Boolean(accountRateLimits?.secondary),
      sessionResetLabel: formatUsageReset(
        accountRateLimits?.primary?.resetsAt,
        'usage.sessionReset',
      ),
      weeklyResetLabel: formatUsageReset(
        accountRateLimits?.secondary?.resetsAt,
        'usage.weeklyReset',
      ),
    };
  }, [accountRateLimits, formatUsageReset, resolveUsagePercent]);

  const showToastMessage = useCallback((message: string) => {
    setToastMessage(message);
    setShowToast(true);
    setTimeout(() => {
      setShowToast(false);
    }, 1500);
  }, []);

  /**
   * Calculate dropdown position using fixed positioning
   */
  const updateDropdownPosition = useCallback(() => {
    if (!buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const estimatedHeight = 400;
    
    // Check if there's enough space above (dropdown opens upward)
    const spaceAbove = rect.top - 4;
    const spaceBelow = viewportHeight - rect.bottom - 4;
    
    // Default: open upward (bottom: '100%')
    if (spaceAbove >= estimatedHeight || spaceAbove >= spaceBelow) {
      setDropdownStyle({
        position: 'fixed',
        bottom: viewportHeight - rect.top + 4,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 220)),
        minWidth: 200,
        maxHeight: Math.min(450, spaceAbove),
        zIndex: 10000,
      });
    } else {
      // Fallback: open downward
      setDropdownStyle({
        position: 'fixed',
        top: rect.bottom + 4,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 220)),
        minWidth: 200,
        maxHeight: Math.min(450, spaceBelow),
        zIndex: 10000,
      });
    }
  }, []);

  /**
   * Calculate submenu position
   */
  const updateSubmenuPosition = useCallback(() => {
    if (!submenuTriggerRef.current) return;
    const rect = submenuTriggerRef.current.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const submenuWidth = 280;
    const submenuHeight = 300;
    
    // Try to show on the right first, fallback to left
    const spaceRight = viewportWidth - rect.right - 8;
    const spaceLeft = rect.left - 8;
    
    const showOnRight = spaceRight >= submenuWidth || spaceRight >= spaceLeft;
    
    setSubmenuStyle({
      position: 'fixed',
      top: Math.max(8, Math.min(rect.top, viewportHeight - submenuHeight - 8)),
      left: showOnRight 
        ? Math.max(8, rect.right + 4)
        : Math.max(8, rect.left - submenuWidth - 4),
      minWidth: 180,
      maxHeight: Math.min(400, viewportHeight - 16),
      zIndex: 10001,
    });
  }, []);

  const handleToggle = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setIsOpen(!isOpen);
    if (!isOpen) {
      setActiveSubmenu('none');
    }
  }, [isOpen]);

  const handleProviderSelect = useCallback((pId: string) => {
    const provider = providers.find((p) => p.id === pId);
    if (!provider) return;

    if (!provider.enabled) {
      showToastMessage(t('settings.provider.featureComingSoon'));
      return;
    }

    onProviderChange(pId);
    setIsOpen(false);
    setActiveSubmenu('none');
  }, [onProviderChange, providers, showToastMessage, t]);

  const loadAgents = useCallback(async () => {
    if (agentAbortControllerRef.current) {
      agentAbortControllerRef.current.abort();
    }

    const controller = new AbortController();
    agentAbortControllerRef.current = controller;

    setAgentsLoading(true);
    try {
      const list = await agentProvider('', controller.signal);
      if (controller.signal.aborted) return;
      setAgentItems(list);
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
      setAgentItems([{
        id: EMPTY_STATE_ID,
        name: t('settings.agent.loadFailed'),
        prompt: '',
      }, {
        id: CREATE_NEW_AGENT_ID,
        name: t('settings.agent.createAgent'),
        prompt: '',
      }]);
    } finally {
      if (!controller.signal.aborted) {
        setAgentsLoading(false);
      }
    }
  }, [t]);

  const refreshUsageSnapshot = useCallback(async () => {
    if (!onRefreshAccountRateLimits || usageLoadingRef.current) {
      return;
    }
    usageLoadingRef.current = true;
    setUsageLoading(true);
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        Promise.resolve(onRefreshAccountRateLimits()),
        new Promise<void>((resolve) => {
          timeoutId = setTimeout(resolve, USAGE_REFRESH_TIMEOUT_MS);
        }),
      ]);
    } catch {
      // Ignore refresh failures so the menu remains usable.
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      usageLoadingRef.current = false;
      setUsageLoading(false);
    }
  }, [onRefreshAccountRateLimits]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        buttonRef.current &&
        !buttonRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
        setActiveSubmenu('none');
      }
    };

    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  /**
   * Update dropdown position when opened
   */
  useEffect(() => {
    if (isOpen) {
      updateDropdownPosition();
      const handleResize = () => updateDropdownPosition();
      window.addEventListener('resize', handleResize);
      window.addEventListener('scroll', handleResize, true);
      return () => {
        window.removeEventListener('resize', handleResize);
        window.removeEventListener('scroll', handleResize, true);
      };
    }
  }, [isOpen, updateDropdownPosition]);

  /**
   * Update submenu position when active submenu changes
   */
  useEffect(() => {
    if (activeSubmenu !== 'none') {
      updateSubmenuPosition();
      const handleResize = () => updateSubmenuPosition();
      window.addEventListener('resize', handleResize);
      window.addEventListener('scroll', handleResize, true);
      return () => {
        window.removeEventListener('resize', handleResize);
        window.removeEventListener('scroll', handleResize, true);
      };
    }
  }, [activeSubmenu, updateSubmenuPosition]);

  useEffect(() => {
    if (activeSubmenu !== 'agent') return;
    loadAgents();
  }, [activeSubmenu, loadAgents]);

  useEffect(() => {
    if (activeSubmenu !== 'usage') return;
    void refreshUsageSnapshot();
  }, [activeSubmenu, refreshUsageSnapshot]);

  useEffect(() => {
    return () => {
      if (agentAbortControllerRef.current) {
        agentAbortControllerRef.current.abort();
      }
    };
  }, []);

  const renderProviderSubmenu = () => createPortal(
    <div
      className="selector-dropdown"
      style={submenuStyle}
    >
      {providers.map((provider) => (
        <div
          key={provider.id}
          className={`selector-option ${provider.id === providerId ? 'selected' : ''} ${!provider.enabled ? 'disabled' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            handleProviderSelect(provider.id);
          }}
        >
          <div style={{ width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ProviderIcon providerId={provider.id} size={14}  />
          </div>
          <span>{provider.label}</span>
          {provider.version ? <span>{` (${provider.version})`}</span> : null}
          {provider.id === providerId && <span className="codicon codicon-check check-mark" />}
        </div>
      ))}
    </div>,
    document.body
  );

  const renderAgentSubmenu = () => createPortal(
    <div
      className="selector-dropdown"
      style={{ ...submenuStyle, minWidth: 320, maxWidth: 360, maxHeight: 360, overflowY: 'auto', overscrollBehavior: 'contain' }}
      onMouseEnter={(e) => {
        e.stopPropagation();
        setActiveSubmenu('agent');
      }}
    >
      {agentsLoading ? (
        <div className="selector-option" style={{ cursor: 'default' }}>
          <span className="codicon codicon-loading codicon-modifier-spin" />
          <span>{t('chat.loadingDropdown')}</span>
        </div>
      ) : (
        agentItems.map((agent) => {
          const isInfo = agent.id === EMPTY_STATE_ID;
          const isCreate = agent.id === CREATE_NEW_AGENT_ID;
          const isSelected = !!selectedAgent && selectedAgent.id === agent.id;

          return (
            <div
              key={agent.id}
              className={`selector-option ${isSelected ? 'selected' : ''} ${isInfo ? 'disabled' : ''}`}
              style={{
                alignItems: 'flex-start',
                cursor: isInfo ? 'default' : 'pointer',
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (isInfo) return;

                if (isCreate) {
                  setIsOpen(false);
                  setActiveSubmenu('none');
                  onOpenAgentSettings?.();
                  return;
                }

                onAgentSelect?.({
                  id: agent.id,
                  name: agent.name,
                  prompt: agent.prompt,
                  icon: agent.icon,
                });
                setIsOpen(false);
                setActiveSubmenu('none');
              }}
            >
              {isCreate ? (
                <span className="codicon codicon-add" />
              ) : isInfo ? (
                <span className="codicon codicon-info" />
              ) : (
                <AgentIcon
                  icon={agent.icon}
                  seed={agent.id || agent.name}
                  fallback="codicon-robot"
                  className="selector-option-agent-icon"
                  size={16}
                />
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, flex: 1 }}>
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{agent.name}</span>
                {agent.prompt ? (
                  <span className="model-description" style={{ fontStyle: 'normal', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {agent.prompt.length > 60 ? agent.prompt.substring(0, 60) + '...' : agent.prompt}
                  </span>
                ) : isCreate ? (
                  <span className="model-description" style={{ fontStyle: 'normal' }}>{t('settings.agent.createAgentHint')}</span>
                ) : null}
              </div>
              {isSelected && <span className="codicon codicon-check check-mark" />}
            </div>
          );
        })
      )}
    </div>,
    document.body
  );

  const renderUsageSubmenu = () => createPortal(
    <div
      className="selector-dropdown selector-usage-dropdown"
      style={{ ...submenuStyle, minWidth: 280 }}
    >
      <div className="selector-usage-header">
        <span>{t('home.usageSnapshot')}</span>
        <button
          type="button"
          className="selector-usage-refresh"
          onClick={(e) => {
            e.stopPropagation();
            void refreshUsageSnapshot();
          }}
          title={t('home.refreshUsage')}
        >
          <span className={`codicon ${usageLoading ? 'codicon-loading codicon-modifier-spin' : 'codicon-refresh'}`} />
        </button>
      </div>

      <div className="selector-usage-row">
        <div className="selector-usage-row-top">
          <span>5h limit</span>
          <span>
            {usageSnapshot.sessionPercent === null
              ? '--'
              : `${usageSnapshot.sessionPercent}% ${t(
                  usageShowRemaining ? 'usage.remaining' : 'usage.used',
                )}`}
          </span>
        </div>
        <div className="selector-usage-progress-track" aria-hidden>
          <span
            className="selector-usage-progress-fill"
            style={{ width: `${usageSnapshot.sessionPercent ?? 0}%` }}
          />
        </div>
        {usageSnapshot.sessionResetLabel && (
          <div className="selector-usage-reset">{usageSnapshot.sessionResetLabel}</div>
        )}
      </div>

      {usageSnapshot.showWeekly && (
        <div className="selector-usage-row">
          <div className="selector-usage-row-top">
            <span>Weekly limit</span>
            <span>
              {usageSnapshot.weeklyPercent === null
                ? '--'
                : `${usageSnapshot.weeklyPercent}% ${t(
                    usageShowRemaining ? 'usage.remaining' : 'usage.used',
                  )}`}
            </span>
          </div>
          <div className="selector-usage-progress-track" aria-hidden>
            <span
              className="selector-usage-progress-fill"
              style={{ width: `${usageSnapshot.weeklyPercent ?? 0}%` }}
            />
          </div>
          {usageSnapshot.weeklyResetLabel && (
            <div className="selector-usage-reset">{usageSnapshot.weeklyResetLabel}</div>
          )}
        </div>
      )}
    </div>,
    document.body
  );

  const handleCodexSpeedSelect = useCallback((mode: Exclude<CodexSpeedMode, 'unknown'>) => {
    onCodexSpeedModeChange?.(mode);
    setIsOpen(false);
    setActiveSubmenu('none');
  }, [onCodexSpeedModeChange]);

  const handleCodexReviewQuickStart = useCallback(() => {
    onCodexReviewQuickStart?.();
    setIsOpen(false);
    setActiveSubmenu('none');
  }, [onCodexReviewQuickStart]);

  const renderSpeedSubmenu = () => createPortal(
    <div
      className="selector-dropdown"
      style={submenuStyle}
      onMouseEnter={(e) => {
        e.stopPropagation();
        setActiveSubmenu('speed');
      }}
    >
      <div
        className="selector-option selector-option-speed-standard"
        onClick={(e) => {
          e.stopPropagation();
          handleCodexSpeedSelect('standard');
        }}
      >
        <span>{t('composer.speedStandard')}</span>
        {codexSpeedMode === 'standard' && <span className="codicon codicon-check check-mark" />}
      </div>
      <div
        className="selector-option selector-option-speed-fast"
        onClick={(e) => {
          e.stopPropagation();
          handleCodexSpeedSelect('fast');
        }}
      >
        <span>{t('composer.speedFast')}</span>
        {codexSpeedMode === 'fast' && <span className="codicon codicon-check check-mark" />}
      </div>
    </div>,
    document.body
  );

  return (
    <div style={{ position: 'relative', display: 'inline-block' }}>
      <button
        ref={buttonRef}
        className="selector-button config-button"
        onClick={handleToggle}
        title={t('settings.configure', 'Configure')}
      >
        <span className="codicon codicon-settings" />
      </button>

      {isOpen && createPortal(
        <div
          ref={dropdownRef}
          className="selector-dropdown"
          style={dropdownStyle}
        >
          {/* CLI Tool Item */}
          <div 
            className="selector-option" 
            onMouseEnter={() => setActiveSubmenu('provider')}
            onMouseLeave={() => setActiveSubmenu('none')}
            style={{ position: 'relative' }}
          >
            <div style={{ width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <ProviderIcon providerId={currentProviderInfo.id} size={14} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <span>
                {currentProviderInfo.label}
                {currentProviderInfo.version ? ` (${currentProviderInfo.version})` : ''}
              </span>
            </div>
            <div 
              style={{ 
                marginLeft: 'auto',
                display: 'flex',
                alignItems: 'center',
                alignSelf: 'stretch',
                paddingLeft: '12px',
                cursor: 'pointer'
              }}
            >
              <span className="codicon codicon-chevron-right" style={{ fontSize: '12px' }} />
            </div>
            
            {activeSubmenu === 'provider' && renderProviderSubmenu()}
          </div>


          {/* Divider */}
          <div style={{ height: 1, background: 'var(--dropdown-border)', margin: '4px 0', opacity: 0.5 }} />

          {/* Agent Item (Disabled) */}
          <div
            className="selector-option"
            onMouseEnter={() => setActiveSubmenu('agent')}
            onMouseLeave={() => setActiveSubmenu('none')}
            style={{ position: 'relative' }}
          >
            <AgentIcon
              icon={selectedAgent?.icon}
              seed={selectedAgent?.id || selectedAgent?.name}
              fallback="codicon-robot"
              className="selector-option-agent-icon"
              size={16}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <span>{t('settings.agent.title')}</span>
              {selectedAgent?.name ? (
                <span className="model-description" style={{ fontStyle: 'normal' }}>
                  {selectedAgent.name}
                </span>
              ) : null}
            </div>
            <div 
              style={{ 
                marginLeft: 'auto',
                display: 'flex',
                alignItems: 'center',
                alignSelf: 'stretch',
                paddingLeft: '12px',
                cursor: 'pointer'
              }}
            >
              <span className="codicon codicon-chevron-right" style={{ fontSize: '12px' }} />
            </div>

            {activeSubmenu === 'agent' && renderAgentSubmenu()}
          </div>

          {/* Divider */}
          <div style={{ height: 1, background: 'var(--dropdown-border)', margin: '4px 0', opacity: 0.5 }} />

          {/* Streaming Switch Item */}
          <div
            className="selector-option"
            onClick={(e) => {
              e.stopPropagation();
              onStreamingEnabledChange?.(!streamingEnabled);
            }}
            onMouseEnter={() => setActiveSubmenu('none')}
            style={{ justifyContent: 'space-between', cursor: 'pointer' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="codicon codicon-sync" />
              <span>{t('settings.basic.streaming.label')}</span>
            </div>
            <Switch
              size="small"
              checked={streamingEnabled ?? true}
              onClick={(checked, e) => {
                 e.stopPropagation();
                 onStreamingEnabledChange?.(checked);
              }}
            />
          </div>

          {/* Divider */}
          <div style={{ height: 1, background: 'var(--dropdown-border)', margin: '4px 0', opacity: 0.5 }} />

          {/* Thinking Switch Item */}
          <div
            className="selector-option"
            onClick={(e) => {
              e.stopPropagation();
              onToggleThinking?.(!alwaysThinkingEnabled);
            }}
            onMouseEnter={() => setActiveSubmenu('none')}
            style={{ justifyContent: 'space-between', cursor: 'pointer' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="codicon codicon-lightbulb" />
              <span>{t('common.thinking')}</span>
            </div>
            <Switch
              size="small"
              checked={alwaysThinkingEnabled ?? false}
              onClick={(checked, e) => {
                 e.stopPropagation();
                 onToggleThinking?.(checked);
              }}
            />
          </div>

          {isCodexProvider && (
            <>
              <div style={{ height: 1, background: 'var(--dropdown-border)', margin: '4px 0', opacity: 0.5 }} />
              <div
                className="selector-option selector-option-plan-mode"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePlanModeToggle(!isPlanModeEnabled);
                }}
                onMouseEnter={() => setActiveSubmenu('none')}
                style={{ justifyContent: 'space-between', cursor: 'pointer' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="codicon codicon-git-branch" />
                  <span>{t('composer.planModeToggle')}</span>
                </div>
                <Switch
                  size="small"
                  checked={isPlanModeEnabled}
                  disabled={!onSelectCollaborationMode}
                  onClick={(checked, e) => {
                     e.stopPropagation();
                     handlePlanModeToggle(checked);
                  }}
                />
              </div>
            </>
          )}

          {isCodexProvider && (
            <>
              <div style={{ height: 1, background: 'var(--dropdown-border)', margin: '4px 0', opacity: 0.5 }} />
              <div
                className="selector-option selector-option-speed"
                onMouseEnter={() => setActiveSubmenu('speed')}
                onMouseLeave={() => setActiveSubmenu('none')}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveSubmenu('speed');
                }}
                style={{ position: 'relative' }}
              >
                <span className="codicon codicon-zap" />
                <span>{t('composer.speed')}</span>
                <div
                  style={{
                    marginLeft: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    alignSelf: 'stretch',
                    paddingLeft: '12px',
                    cursor: 'pointer',
                  }}
                >
                  <span className="codicon codicon-chevron-right" style={{ fontSize: '12px' }} />
                </div>
                {activeSubmenu === 'speed' && renderSpeedSubmenu()}
              </div>
            </>
          )}

          {supportsReviewQuickAction && (
            <>
              <div style={{ height: 1, background: 'var(--dropdown-border)', margin: '4px 0', opacity: 0.5 }} />
              <div
                className="selector-option selector-option-review-quick"
                onMouseEnter={() => setActiveSubmenu('none')}
                onClick={(e) => {
                  e.stopPropagation();
                  handleCodexReviewQuickStart();
                }}
                style={{ cursor: 'pointer' }}
              >
                <span className="codicon codicon-search" />
                <span>{t('composer.reviewQuickAction')}</span>
              </div>
            </>
          )}

          {isCodexProvider && (
            <>
              <div style={{ height: 1, background: 'var(--dropdown-border)', margin: '4px 0', opacity: 0.5 }} />
              <div
                className="selector-option selector-option-live-usage"
                onMouseEnter={() => setActiveSubmenu('usage')}
                onMouseLeave={() => setActiveSubmenu('none')}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveSubmenu('usage');
                }}
                style={{ position: 'relative' }}
              >
                <span className="codicon codicon-pulse" />
                <span>{t('composer.liveUsage')}</span>
                <div
                  style={{
                    marginLeft: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    alignSelf: 'stretch',
                    paddingLeft: '12px',
                    cursor: 'pointer',
                  }}
                  title={t('home.usageSnapshot')}
                >
                  <span className="codicon codicon-chevron-right" style={{ fontSize: '12px' }} />
                </div>
                {activeSubmenu === 'usage' && renderUsageSubmenu()}
              </div>
            </>
          )}
        </div>,
        document.body
      )}

      {showToast && createPortal(
        <div className="selector-toast" style={{ zIndex: 20000 }}>
          {toastMessage}
        </div>,
        document.body
      )}
    </div>
  );
};
