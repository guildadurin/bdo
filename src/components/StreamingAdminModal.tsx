import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Database,
  Loader2,
  MicOff,
  Pencil,
  Plus,
  Radar,
  Shield,
  StopCircle,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  deleteStreamingChannel,
  deleteStreamingProfile,
  ensureDefaultChannels,
  reorderStreamingChannels,
  saveStreamingChannel,
  saveStreamingConfig,
} from '../lib/streamingStore';
import {
  DEFAULT_STUN_URLS,
  probeIceServers,
  resolveEffectiveIceServers,
  SUGGESTED_RTDB_RULES,
  type AdminActionType,
  type IceLogEntry,
  type IceProbeResult,
  type PeerStats,
  type RoomHostInfo,
  type RoomParticipant,
  type SignalingMode,
  type StreamingChannel,
  type StreamingConfig,
  type StreamingProfile,
} from '../lib/streamingTypes';

interface StreamingAdminModalProps {
  open: boolean;
  adminUid: string;
  channels: StreamingChannel[];
  config: StreamingConfig;
  profiles: Record<string, StreamingProfile>;
  signalingMode: SignalingMode;
  activeChannel: StreamingChannel | null;
  participants: RoomParticipant[];
  hostInfo: RoomHostInfo | null;
  statsMap: Record<string, PeerStats>;
  iceLogs: IceLogEntry[];
  onClose: () => void;
  onForceEndStream: () => Promise<void>;
  onActionUser: (targetUid: string, type: AdminActionType) => Promise<void>;
  onEditProfile: (profile: StreamingProfile) => void;
}

type AdminTab = 'canais' | 'moderacao' | 'perfis' | 'rede' | 'logs' | 'regras';

export function StreamingAdminModal({
  open,
  adminUid,
  channels,
  config,
  profiles,
  signalingMode,
  activeChannel,
  participants,
  hostInfo,
  statsMap,
  iceLogs,
  onClose,
  onForceEndStream,
  onActionUser,
  onEditProfile,
}: StreamingAdminModalProps) {
  const [tab, setTab] = useState<AdminTab>('canais');
  const [busy, setBusy] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<IceProbeResult | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newBitrate, setNewBitrate] = useState(8000);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editBitrate, setEditBitrate] = useState(8000);

  const [dbUrl, setDbUrl] = useState(config.databaseUrl);
  const [stunText, setStunText] = useState(config.stunUrls.join('\n'));
  const [turnText, setTurnText] = useState(config.turnUrls.join('\n'));
  const [turnUser, setTurnUser] = useState(config.turnUsername);
  const [turnCred, setTurnCred] = useState(config.turnCredential);
  const [turnApiUrl, setTurnApiUrl] = useState(config.turnApiUrl);

  useEffect(() => {
    if (open) {
      setDbUrl(config.databaseUrl);
      setStunText((config.stunUrls.length ? config.stunUrls : DEFAULT_STUN_URLS).join('\n'));
      setTurnText(config.turnUrls.join('\n'));
      setTurnUser(config.turnUsername);
      setTurnCred(config.turnCredential);
      setTurnApiUrl(config.turnApiUrl || '');
      setFeedback(null);
      setError(null);
    }
  }, [open, config]);

  if (!open) return null;

  const flash = (msg: string) => {
    setError(null);
    setFeedback(msg);
    window.setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 4000);
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveStreamingChannel(
        { name: newName, description: newDesc, order: channels.length, maxBitrateKbps: newBitrate },
        adminUid
      );
      setNewName('');
      setNewDesc('');
      setNewBitrate(8000);
      flash('Canal criado com sucesso.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar canal.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (ch: StreamingChannel) => {
    setBusy(true);
    setError(null);
    try {
      await saveStreamingChannel(
        { id: ch.id, name: editName, description: editDesc, order: ch.order, maxBitrateKbps: editBitrate },
        adminUid
      );
      setEditingId(null);
      flash('Canal atualizado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar canal.');
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= channels.length) return;
    const copy = [...channels];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    setBusy(true);
    try {
      await reorderStreamingChannels(copy, adminUid);
      flash('Ordem dos canais salva.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao reordenar.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteChannel = async (ch: StreamingChannel) => {
    setBusy(true);
    setError(null);
    try {
      await deleteStreamingChannel(ch.id);
      flash(`Canal "${ch.name}" excluído.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir canal.');
    } finally {
      setBusy(false);
    }
  };

  const handleSeedDefaults = async () => {
    setBusy(true);
    setError(null);
    try {
      await ensureDefaultChannels(adminUid);
      flash('Canais padrão gravados.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao restaurar canais.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNetwork = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveStreamingConfig(
        {
          databaseUrl: dbUrl.trim(),
          stunUrls: stunText.split('\n').map((s) => s.trim()).filter(Boolean),
          turnUrls: turnText.split('\n').map((s) => s.trim()).filter(Boolean),
          turnUsername: turnUser.trim(),
          turnCredential: turnCred.trim(),
          turnApiUrl: turnApiUrl.trim(),
        },
        adminUid
      );
      flash('Configurações de STUN/TURN e Realtime Database salvas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração de rede.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunProbe = async () => {
    setProbing(true);
    setProbeResult(null);
    setError(null);
    try {
      const servers = await resolveEffectiveIceServers({
        databaseUrl: dbUrl.trim(),
        stunUrls: stunText.split('\n').map((s) => s.trim()).filter(Boolean),
        turnUrls: turnText.split('\n').map((s) => s.trim()).filter(Boolean),
        turnUsername: turnUser.trim(),
        turnCredential: turnCred.trim(),
        turnApiUrl: turnApiUrl.trim(),
      });
      const result = await probeIceServers(servers, 5000);
      setProbeResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha no teste STUN/TURN.');
    } finally {
      setProbing(false);
    }
  };

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(SUGGESTED_RTDB_RULES);
      setCopiedRules(true);
      window.setTimeout(() => setCopiedRules(false), 2500);
    } catch {
      setError('Selecione e copie o JSON manualmente.');
    }
  };

  const profileList = Object.values(profiles);
  const tabs: { id: AdminTab; label: string }[] = [
    { id: 'canais', label: 'Canais' },
    { id: 'moderacao', label: 'Moderação' },
    { id: 'perfis', label: `Perfis (${profileList.length})` },
    { id: 'rede', label: 'Rede & ICE' },
    { id: 'logs', label: `Logs (${iceLogs.length})` },
    { id: 'regras', label: 'Regras RTDB' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Painel Admin — Streaming e Call"
    >
      <div className="w-full max-w-3xl bg-[#12100d] border border-[#c9a14a]/40 rounded-sm shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#c9a14a]/25 bg-[#0d0b09]">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#e6c678]" />
            <h3 className="font-display text-sm tracking-[0.12em] text-[#f2ece1]">
              Painel Admin — Go Live &amp; Call
            </h3>
          </div>
          <button type="button" onClick={onClose} className="text-[#9c9282] hover:text-[#f2ece1] cursor-pointer p-1" aria-label="Fechar">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1 px-4 pt-3 border-b border-[#c9a14a]/15 bg-[#0e0c09]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                tab === t.id ? 'border-[#e6c678] text-[#e6c678]' : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {feedback && (
            <div className="text-xs text-emerald-300 bg-emerald-950/45 border border-emerald-500/35 px-3 py-2 rounded-sm">
              {feedback}
            </div>
          )}
          {error && (
            <div className="text-xs text-rose-300 bg-rose-950/45 border border-rose-500/35 px-3 py-2 rounded-sm">
              {error}
            </div>
          )}

          {/* CANAIS */}
          {tab === 'canais' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-[#9c9282]">
                  Gerencie salas de voz, ordem e bitrate máximo (até 12 Mbps).
                </p>
                <button
                  type="button"
                  onClick={handleSeedDefaults}
                  disabled={busy}
                  className="px-2.5 py-1 text-[11px] bg-[#1d1813] hover:bg-[#2a221b] border border-[#c9a14a]/30 text-[#e6c678] rounded-sm cursor-pointer"
                >
                  Restaurar Canais Padrão
                </button>
              </div>

              <div className="space-y-2">
                {channels.map((ch, idx) => (
                  <div key={ch.id} className="p-3 bg-[#090807] border border-[#c9a14a]/20 rounded-sm">
                    {editingId === ch.id ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={editName}
                            maxLength={40}
                            onChange={(e) => setEditName(e.target.value)}
                            className="px-2.5 py-1.5 text-xs bg-[#14110d] border border-[#c9a14a]/30 text-[#f2ece1] rounded-sm outline-none"
                          />
                          <input
                            type="text"
                            value={editDesc}
                            maxLength={160}
                            onChange={(e) => setEditDesc(e.target.value)}
                            className="px-2.5 py-1.5 text-xs bg-[#14110d] border border-[#c9a14a]/30 text-[#f2ece1] rounded-sm outline-none"
                          />
                          <input
                            type="number"
                            min={400}
                            max={12000}
                            step={100}
                            value={editBitrate}
                            onChange={(e) => setEditBitrate(Number(e.target.value) || 4000)}
                            className="px-2.5 py-1.5 text-xs bg-[#14110d] border border-[#c9a14a]/30 text-[#f2ece1] rounded-sm outline-none"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <button type="button" onClick={() => setEditingId(null)} className="px-3 py-1 text-xs text-[#9c9282] cursor-pointer">
                            Cancelar
                          </button>
                          <button type="button" onClick={() => handleSaveEdit(ch)} disabled={busy} className="px-3 py-1 text-xs font-semibold bg-[#c9a14a] text-[#090807] rounded-sm cursor-pointer">
                            Salvar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#f2ece1] truncate">
                            {ch.name}
                            <span className="text-[11px] font-mono text-[#e6c678] ml-2">
                              máx. {ch.maxBitrateKbps} kbps
                            </span>
                          </p>
                          <p className="text-xs text-[#9c9282] truncate">{ch.description || 'Sem descrição'}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button type="button" onClick={() => handleMove(idx, -1)} disabled={idx === 0 || busy} className="p-1.5 text-[#a69c8c] hover:text-[#f2ece1] disabled:opacity-30 cursor-pointer" aria-label="Mover para cima">
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button type="button" onClick={() => handleMove(idx, 1)} disabled={idx === channels.length - 1 || busy} className="p-1.5 text-[#a69c8c] hover:text-[#f2ece1] disabled:opacity-30 cursor-pointer" aria-label="Mover para baixo">
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(ch.id);
                              setEditName(ch.name);
                              setEditDesc(ch.description);
                              setEditBitrate(ch.maxBitrateKbps);
                            }}
                            className="px-2 py-1 text-[11px] bg-[#1d1813] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm cursor-pointer"
                          >
                            Editar
                          </button>
                          <button type="button" onClick={() => handleDeleteChannel(ch)} disabled={busy || channels.length <= 1} className="p-1.5 text-[#a69c8c] hover:text-rose-400 disabled:opacity-30 cursor-pointer" aria-label="Excluir">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <form onSubmit={handleCreateChannel} className="p-3.5 bg-[#0d0b09] border border-[#c9a14a]/20 rounded-sm space-y-2.5">
                <p className="text-xs font-medium text-[#e6c678] flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> Criar novo canal
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input type="text" required maxLength={40} placeholder="Nome" value={newName} onChange={(e) => setNewName(e.target.value)} className="px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none" />
                  <input type="text" maxLength={160} placeholder="Descrição" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className="px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none" />
                  <input type="number" min={400} max={12000} step={100} value={newBitrate} onChange={(e) => setNewBitrate(Number(e.target.value) || 8000)} className="px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none" />
                </div>
                <button type="submit" disabled={busy} className="px-4 py-1.5 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] rounded-sm cursor-pointer">
                  Adicionar Canal
                </button>
              </form>
            </div>
          )}

          {/* MODERAÇÃO */}
          {tab === 'moderacao' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-[#090807] border border-[#c9a14a]/20 rounded-sm flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-xs font-medium text-[#f2ece1]">
                    Sala atual: <span className="text-[#e6c678]">{activeChannel?.name || 'Nenhuma'}</span>
                  </p>
                  <p className="text-[11px] text-[#9c9282]">
                    {hostInfo
                      ? `Go Live ativo de ${participants.find((p) => p.uid === hostInfo.uid)?.displayName || hostInfo.uid.slice(0, 8)}`
                      : 'Nenhuma transmissão ativa nesta sala.'}
                  </p>
                </div>
                {hostInfo && (
                  <button type="button" onClick={() => void onForceEndStream()} className="px-3 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-600 text-white rounded-sm cursor-pointer inline-flex items-center gap-1.5">
                    <StopCircle className="w-3.5 h-3.5" /> Encerrar Transmissão
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#cfc6b6]">Participantes na sala ({participants.length})</p>
                {participants.length === 0 ? (
                  <p className="text-xs text-[#8f8575] py-4 text-center border border-dashed border-[#c9a14a]/15 rounded-sm">
                    Entre em um canal para moderar participantes em tempo real.
                  </p>
                ) : (
                  participants.map((p) => (
                    <div key={p.uid} className="flex items-center justify-between gap-3 px-3 py-2 bg-[#090807] border border-[#c9a14a]/18 rounded-sm">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#f2ece1] truncate">
                          {p.displayName}
                          {p.screenSharing && (
                            <span className="ml-1.5 text-[9px] px-1.5 py-0.5 bg-rose-700 text-white rounded-sm">AO VIVO</span>
                          )}
                        </p>
                        <p className="text-[11px] text-[#8f8575]">
                          {p.muted ? 'Mutado' : 'Microfone ativo'} • {p.deafened ? 'Ensurdecido' : 'Ouvindo'}
                        </p>
                      </div>
                      {p.uid !== adminUid && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button type="button" onClick={() => void onActionUser(p.uid, 'mute')} className="px-2 py-1 text-[11px] bg-[#1d1813] hover:bg-amber-900/50 border border-[#c9a14a]/25 text-amber-200 rounded-sm cursor-pointer inline-flex items-center gap-1">
                            <MicOff className="w-3 h-3" /> Mutar
                          </button>
                          <button type="button" onClick={() => void onActionUser(p.uid, 'kick')} className="px-2 py-1 text-[11px] bg-[#1d1813] hover:bg-rose-900/60 border border-rose-500/30 text-rose-200 rounded-sm cursor-pointer inline-flex items-center gap-1">
                            <UserX className="w-3 h-3" /> Remover
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* PERFIS (ADMIN) */}
          {tab === 'perfis' && (
            <div className="space-y-3">
              <p className="text-xs text-[#9c9282]">
                O administrador pode editar ou remover avatar, banner, bio e nome de qualquer perfil de Streaming &amp; Call.
              </p>
              {profileList.length === 0 ? (
                <p className="text-xs text-[#8f8575] py-6 text-center border border-dashed border-[#c9a14a]/15 rounded-sm">
                  Nenhum perfil personalizado salvo ainda.
                </p>
              ) : (
                <div className="space-y-2">
                  {profileList.map((prof) => (
                    <div key={prof.uid} className="flex items-center justify-between gap-3 p-2.5 bg-[#090807] border border-[#c9a14a]/18 rounded-sm">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-[#1d1813] border border-[#c9a14a]/25 overflow-hidden shrink-0 flex items-center justify-center">
                          {prof.avatarUrl ? (
                            <img src={prof.avatarUrl} alt={prof.displayName} className="w-full h-full object-cover" />
                          ) : (
                            <span className="font-display text-xs" style={{ color: prof.accentColor }}>
                              {prof.displayName.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#f2ece1] truncate">
                            {prof.displayName} {prof.handle && <span className="text-[#8f8575]">@{prof.handle}</span>}
                          </p>
                          <p className="text-[11px] text-[#8f8575] truncate">{prof.bio || 'Sem bio'}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onEditProfile(prof)}
                          className="px-2.5 py-1 text-[11px] bg-[#1d1813] hover:bg-[#2a221b] border border-[#c9a14a]/30 text-[#e6c678] rounded-sm cursor-pointer inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" /> Editar
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await deleteStreamingProfile(prof.uid);
                              flash(`Perfil de ${prof.displayName} removido.`);
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Erro ao remover perfil.');
                            }
                          }}
                          className="p-1.5 text-[#a69c8c] hover:text-rose-400 cursor-pointer"
                          title="Excluir perfil personalizado"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* REDE & ICE */}
          {tab === 'rede' && (
            <form onSubmit={handleSaveNetwork} className="space-y-4">
              <div className="flex items-start gap-2.5 p-3 bg-[#0d0b09] border border-[#c9a14a]/25 rounded-sm text-xs">
                <Database className="w-4 h-4 text-[#e6c678] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[#f2ece1] font-medium">
                    Sinalização ativa:{' '}
                    <span className={signalingMode === 'rtdb' ? 'text-emerald-400' : 'text-amber-300'}>
                      {signalingMode === 'rtdb'
                        ? 'Firebase Realtime Database (baixa latência)'
                        : 'Fallback SDP/ICE via Firestore (cole a URL do RTDB abaixo)'}
                    </span>
                  </p>
                  <p className="text-[11px] text-[#9c9282] mt-0.5">
                    Tráfego de vídeo e áudio é 100% P2P — nunca passa pelo banco de dados.
                  </p>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">URL do Firebase Realtime Database</span>
                <input
                  type="url"
                  placeholder="https://encoded-wares-j3zd3-default-rtdb.firebaseio.com"
                  value={dbUrl}
                  onChange={(e) => setDbUrl(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm font-mono"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">Servidores STUN gratuitos (um por linha)</span>
                <textarea
                  rows={3}
                  value={stunText}
                  onChange={(e) => setStunText(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">
                  API TURN dinâmica gratuita (opcional — ex.: Metered OpenRelay HTTPS)
                </span>
                <input
                  type="url"
                  placeholder="https://seu-app.metered.live/api/v1/turn/credentials?apiKey=..."
                  value={turnApiUrl}
                  onChange={(e) => setTurnApiUrl(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
                />
                <span className="text-[10px] text-[#8f8575] block">
                  O fallback público gratuito OpenRelay (Metered) já vem ativado por padrão para redes diferentes (4G/5G/CGNAT). Configure sua própria URL gratuita da Metered para relay dedicado e maior estabilidade.
                </span>
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">Servidores TURN estáticos (opcional, um por linha)</span>
                <textarea
                  rows={2}
                  placeholder={'turn:global.relay.metered.ca:80\nturns:global.relay.metered.ca:443?transport=tcp'}
                  value={turnText}
                  onChange={(e) => setTurnText(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input type="text" value={turnUser} onChange={(e) => setTurnUser(e.target.value)} placeholder="Usuário TURN (opcional)" className="px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none" />
                <input type="password" value={turnCred} onChange={(e) => setTurnCred(e.target.value)} placeholder="Credencial TURN (opcional)" className="px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none" />
              </div>

              {probeResult && (
                <div className="p-3 bg-[#090807] border border-[#c9a14a]/30 rounded-sm text-xs space-y-1">
                  <p className="text-[#e6c678] font-mono">
                    host: {probeResult.hostCount} • srflx: {probeResult.srflxCount} • relay: {probeResult.relayCount} ({probeResult.durationMs}ms)
                  </p>
                  <p className={probeResult.relayCount > 0 ? 'text-emerald-300' : 'text-amber-200'}>
                    {probeResult.summary}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handleRunProbe()}
                  disabled={probing}
                  className="px-3.5 py-2 text-xs bg-[#1d1813] hover:bg-[#2a221b] border border-[#c9a14a]/35 text-[#e6c678] rounded-sm cursor-pointer inline-flex items-center gap-1.5"
                >
                  {probing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
                  Testar STUN / TURN
                </button>
                <button type="submit" disabled={busy} className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] disabled:opacity-60 text-[#090807] rounded-sm cursor-pointer">
                  Salvar Rede
                </button>
              </div>
            </form>
          )}

          {/* LOGS */}
          {tab === 'logs' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#e6c678] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" /> Conexões WebRTC ativas
                </p>
                {Object.keys(statsMap).length === 0 ? (
                  <p className="text-xs text-[#8f8575]">Nenhuma conexão peer ativa.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {Object.entries(statsMap).map(([k, s]) => (
                      <div key={k} className="p-2.5 bg-[#090807] border border-[#c9a14a]/20 rounded-sm text-[11px] font-mono space-y-0.5">
                        <p className="text-[#e6c678]">[{s.channelKind}] {s.peerUid.slice(0, 12)}</p>
                        <p className="text-[#f2ece1]">ICE: {s.iceState} • Conn: {s.connectionState}</p>
                        <p className="text-[#cfc6b6]">Candidate: <strong>{s.candidateType}</strong> • Codec: <strong>{s.codec}</strong></p>
                        <p className="text-[#9c9282]">{s.width}×{s.height} @ {s.fps}fps • {s.bitrateKbps} kbps • Perda: {s.packetsLost} • RTT: {s.rttMs}ms</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="max-h-60 overflow-y-auto bg-[#090807] border border-[#c9a14a]/15 rounded-sm p-2 space-y-1 font-mono text-[11px]">
                {iceLogs.length === 0 ? (
                  <p className="text-[#8f8575] p-2">Sem logs registrados.</p>
                ) : (
                  iceLogs.map((log) => (
                    <div key={log.id} className="border-b border-white/5 pb-1 text-[#cfc6b6]">
                      <span className="text-[#8f8575]">{new Date(log.ts).toLocaleTimeString('pt-BR')}</span>{' '}
                      <span className="text-[#e6c678]">[{log.channelKind}:{log.event}]</span>{' '}
                      <span>{log.detail}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* REGRAS RTDB */}
          {tab === 'regras' && (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="text-xs text-[#cfc6b6] space-y-1">
                  <p className="font-medium text-[#f2ece1]">Ativação Gratuita do Realtime Database</p>
                  <p className="text-[11px] text-[#9c9282]">
                    1. No Console Firebase → <strong>Realtime Database</strong> → Criar banco de dados.<br />
                    2. Cole este JSON na aba <strong>Regras</strong> e clique em Publicar.<br />
                    3. Copie a URL do banco e cole em <strong>Admin → Rede &amp; ICE</strong>.
                  </p>
                </div>
                <button type="button" onClick={handleCopyRules} className="px-3 py-1.5 text-xs bg-[#1d1813] hover:bg-[#2a221b] border border-[#c9a14a]/35 text-[#e6c678] rounded-sm cursor-pointer inline-flex items-center gap-1.5 shrink-0">
                  {copiedRules ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedRules ? 'Copiado!' : 'Copiar Regras'}
                </button>
              </div>
              <pre className="p-3 bg-[#090807] border border-[#c9a14a]/20 rounded-sm text-[11px] font-mono text-[#cfc6b6] overflow-x-auto max-h-80">
                {SUGGESTED_RTDB_RULES}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
