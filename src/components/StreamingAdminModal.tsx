import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Database,
  MicOff,
  Plus,
  Shield,
  StopCircle,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  deleteStreamingChannel,
  ensureDefaultChannels,
  reorderStreamingChannels,
  saveStreamingChannel,
  saveStreamingConfig,
} from '../lib/streamingStore';
import {
  DEFAULT_STUN_URLS,
  SUGGESTED_RTDB_RULES,
  type AdminActionType,
  type IceLogEntry,
  type PeerStats,
  type RoomHostInfo,
  type RoomParticipant,
  type SignalingMode,
  type StreamingChannel,
  type StreamingConfig,
} from '../lib/streamingTypes';

interface StreamingAdminModalProps {
  open: boolean;
  adminUid: string;
  channels: StreamingChannel[];
  config: StreamingConfig;
  signalingMode: SignalingMode;
  activeChannel: StreamingChannel | null;
  participants: RoomParticipant[];
  hostInfo: RoomHostInfo | null;
  statsMap: Record<string, PeerStats>;
  iceLogs: IceLogEntry[];
  onClose: () => void;
  onForceEndStream: () => Promise<void>;
  onActionUser: (targetUid: string, type: AdminActionType) => Promise<void>;
}

type AdminTab = 'canais' | 'moderacao' | 'rede' | 'logs' | 'regras';

export function StreamingAdminModal({
  open,
  adminUid,
  channels,
  config,
  signalingMode,
  activeChannel,
  participants,
  hostInfo,
  statsMap,
  iceLogs,
  onClose,
  onForceEndStream,
  onActionUser,
}: StreamingAdminModalProps) {
  const [tab, setTab] = useState<AdminTab>('canais');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);

  // New/Edit channel state
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newBitrate, setNewBitrate] = useState(6000);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editBitrate, setEditBitrate] = useState(6000);

  // Network config state
  const [dbUrl, setDbUrl] = useState(config.databaseUrl);
  const [stunText, setStunText] = useState(config.stunUrls.join('\n'));
  const [turnText, setTurnText] = useState(config.turnUrls.join('\n'));
  const [turnUser, setTurnUser] = useState(config.turnUsername);
  const [turnCred, setTurnCred] = useState(config.turnCredential);

  useEffect(() => {
    if (open) {
      setDbUrl(config.databaseUrl);
      setStunText((config.stunUrls.length ? config.stunUrls : DEFAULT_STUN_URLS).join('\n'));
      setTurnText(config.turnUrls.join('\n'));
      setTurnUser(config.turnUsername);
      setTurnCred(config.turnCredential);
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
        {
          name: newName,
          description: newDesc,
          order: channels.length,
          maxBitrateKbps: newBitrate,
        },
        adminUid
      );
      setNewName('');
      setNewDesc('');
      setNewBitrate(6000);
      flash('Canal criado com sucesso.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar canal.');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (ch: StreamingChannel) => {
    setEditingId(ch.id);
    setEditName(ch.name);
    setEditDesc(ch.description);
    setEditBitrate(ch.maxBitrateKbps);
  };

  const handleSaveEdit = async (ch: StreamingChannel) => {
    setBusy(true);
    setError(null);
    try {
      await saveStreamingChannel(
        {
          id: ch.id,
          name: editName,
          description: editDesc,
          order: ch.order,
          maxBitrateKbps: editBitrate,
        },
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
      setError(err instanceof Error ? err.message : 'Erro ao reordenar canais.');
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
      flash('Canais padrão gravados no Firestore.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao inicializar canais.');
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
          stunUrls: stunText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          turnUrls: turnText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          turnUsername: turnUser.trim(),
          turnCredential: turnCred.trim(),
        },
        adminUid
      );
      flash('Configurações de STUN/TURN e Realtime Database salvas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configurações de rede.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(SUGGESTED_RTDB_RULES);
      setCopiedRules(true);
      window.setTimeout(() => setCopiedRules(false), 2500);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione o texto abaixo.');
    }
  };

  const tabs: { id: AdminTab; label: string }[] = [
    { id: 'canais', label: 'Canais' },
    { id: 'moderacao', label: 'Moderação' },
    { id: 'rede', label: 'Rede & ICE' },
    { id: 'logs', label: `Logs (${iceLogs.length})` },
    { id: 'regras', label: 'Regras RTDB' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Painel Admin de Streaming e Call"
    >
      <div className="w-full max-w-3xl bg-[#12100d] border border-[#c9a14a]/40 rounded-sm shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#c9a14a]/25 bg-[#0d0b09]">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#e6c678]" />
            <h3 className="font-display text-sm tracking-[0.12em] text-[#f2ece1]">
              Painel Admin — Streaming &amp; Call
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#9c9282] hover:text-[#f2ece1] cursor-pointer p-1"
            aria-label="Fechar painel admin"
          >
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
                tab === t.id
                  ? 'border-[#e6c678] text-[#e6c678]'
                  : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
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

          {/* TAB: CANAIS */}
          {tab === 'canais' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-[#9c9282]">
                  Gerencie salas, ordem de exibição e limite de bitrate máximo por canal.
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
                  <div
                    key={ch.id}
                    className="p-3 bg-[#090807] border border-[#c9a14a]/20 rounded-sm space-y-2"
                  >
                    {editingId === ch.id ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={editName}
                            maxLength={40}
                            onChange={(e) => setEditName(e.target.value)}
                            className="px-2.5 py-1.5 text-xs bg-[#14110d] border border-[#c9a14a]/30 text-[#f2ece1] rounded-sm outline-none"
                            placeholder="Nome"
                          />
                          <input
                            type="text"
                            value={editDesc}
                            maxLength={160}
                            onChange={(e) => setEditDesc(e.target.value)}
                            className="px-2.5 py-1.5 text-xs bg-[#14110d] border border-[#c9a14a]/30 text-[#f2ece1] rounded-sm outline-none"
                            placeholder="Descrição"
                          />
                          <input
                            type="number"
                            min={400}
                            max={12000}
                            step={100}
                            value={editBitrate}
                            onChange={(e) => setEditBitrate(Number(e.target.value) || 3000)}
                            className="px-2.5 py-1.5 text-xs bg-[#14110d] border border-[#c9a14a]/30 text-[#f2ece1] rounded-sm outline-none"
                            placeholder="Bitrate kbps"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="px-3 py-1 text-xs text-[#9c9282] hover:text-[#f2ece1] cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(ch)}
                            disabled={busy}
                            className="px-3 py-1 text-xs font-semibold bg-[#c9a14a] text-[#090807] rounded-sm cursor-pointer"
                          >
                            Salvar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#f2ece1] truncate">
                            {ch.name}{' '}
                            <span className="text-[11px] font-mono text-[#e6c678] ml-1.5">
                              máx. {ch.maxBitrateKbps} kbps
                            </span>
                          </p>
                          <p className="text-xs text-[#9c9282] truncate">{ch.description || 'Sem descrição'}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMove(idx, -1)}
                            disabled={idx === 0 || busy}
                            className="p-1.5 text-[#a69c8c] hover:text-[#f2ece1] disabled:opacity-30 cursor-pointer"
                            aria-label="Mover para cima"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMove(idx, 1)}
                            disabled={idx === channels.length - 1 || busy}
                            className="p-1.5 text-[#a69c8c] hover:text-[#f2ece1] disabled:opacity-30 cursor-pointer"
                            aria-label="Mover para baixo"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(ch)}
                            className="px-2 py-1 text-[11px] bg-[#1d1813] hover:bg-[#2a221b] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm cursor-pointer"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteChannel(ch)}
                            disabled={busy || channels.length <= 1}
                            className="p-1.5 text-[#a69c8c] hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                            aria-label="Excluir canal"
                          >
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
                  <input
                    type="text"
                    required
                    maxLength={40}
                    placeholder="Nome do canal"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
                  />
                  <input
                    type="text"
                    maxLength={160}
                    placeholder="Descrição curta"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
                  />
                  <input
                    type="number"
                    min={400}
                    max={12000}
                    step={100}
                    value={newBitrate}
                    onChange={(e) => setNewBitrate(Number(e.target.value) || 6000)}
                    className="px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
                    title="Bitrate máximo (kbps)"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] rounded-sm cursor-pointer"
                >
                  Adicionar Canal
                </button>
              </form>
            </div>
          )}

          {/* TAB: MODERAÇÃO */}
          {tab === 'moderacao' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-[#090807] border border-[#c9a14a]/20 rounded-sm flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-xs font-medium text-[#f2ece1]">
                    Sala atual: <span className="text-[#e6c678]">{activeChannel?.name || 'Nenhuma'}</span>
                  </p>
                  <p className="text-[11px] text-[#9c9282]">
                    {hostInfo
                      ? `Transmissão ativa de ${participants.find((p) => p.uid === hostInfo.uid)?.displayName || hostInfo.uid.slice(0, 8)}`
                      : 'Nenhuma transmissão de tela ativa nesta sala.'}
                  </p>
                </div>
                {hostInfo && (
                  <button
                    type="button"
                    onClick={() => void onForceEndStream()}
                    className="px-3 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-600 text-white rounded-sm cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <StopCircle className="w-3.5 h-3.5" />
                    Encerrar Transmissão
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#cfc6b6]">
                  Participantes na sala ({participants.length})
                </p>
                {participants.length === 0 ? (
                  <p className="text-xs text-[#8f8575] py-4 text-center border border-dashed border-[#c9a14a]/15 rounded-sm">
                    Entre em um canal para moderar participantes em tempo real.
                  </p>
                ) : (
                  participants.map((p) => (
                    <div
                      key={p.uid}
                      className="flex items-center justify-between gap-3 px-3 py-2 bg-[#090807] border border-[#c9a14a]/18 rounded-sm"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#f2ece1] truncate">
                          {p.displayName}{' '}
                          {p.screenSharing && (
                            <span className="ml-1 text-[10px] px-1.5 py-0.5 bg-rose-700/80 text-white rounded-sm">
                              AO VIVO
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-[#8f8575] truncate">
                          {p.muted ? 'Mutado' : 'Microfone ativo'} • {p.deafened ? 'Ensurdecido' : 'Ouvindo'}
                        </p>
                      </div>
                      {p.uid !== adminUid && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void onActionUser(p.uid, 'mute')}
                            className="px-2 py-1 text-[11px] bg-[#1d1813] hover:bg-amber-900/50 border border-[#c9a14a]/25 text-amber-200 rounded-sm cursor-pointer inline-flex items-center gap-1"
                          >
                            <MicOff className="w-3 h-3" /> Mutar
                          </button>
                          <button
                            type="button"
                            onClick={() => void onActionUser(p.uid, 'kick')}
                            className="px-2 py-1 text-[11px] bg-[#1d1813] hover:bg-rose-900/60 border border-rose-500/30 text-rose-200 rounded-sm cursor-pointer inline-flex items-center gap-1"
                          >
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

          {/* TAB: REDE & ICE */}
          {tab === 'rede' && (
            <form onSubmit={handleSaveNetwork} className="space-y-4">
              <div className="flex items-start gap-2.5 p-3 bg-[#0d0b09] border border-[#c9a14a]/25 rounded-sm text-xs">
                <Database className="w-4 h-4 text-[#e6c678] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[#f2ece1] font-medium">
                    Modo atual de sinalização:{' '}
                    <span className={signalingMode === 'rtdb' ? 'text-emerald-400' : 'text-amber-300'}>
                      {signalingMode === 'rtdb'
                        ? 'Firebase Realtime Database (baixa latência)'
                        : 'Fallback SDP/ICE via Firestore (configure a URL do RTDB abaixo)'}
                    </span>
                  </p>
                  <p className="text-[11px] text-[#9c9282] mt-0.5">
                    Nenhuma mídia (vídeo, áudio ou base64) passa pelo banco — apenas SDP e ICE candidates.
                  </p>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">
                  URL do Firebase Realtime Database (opcional, recomendado)
                </span>
                <input
                  type="url"
                  placeholder="https://encoded-wares-j3zd3-default-rtdb.firebaseio.com"
                  value={dbUrl}
                  onChange={(e) => setDbUrl(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm font-mono"
                />
                <span className="text-[11px] text-[#8f8575] block">
                  Ative o Realtime Database no Console Firebase e cole a URL aqui (ou defina VITE_FIREBASE_DATABASE_URL).
                </span>
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">Servidores STUN (um por linha)</span>
                <textarea
                  rows={2}
                  value={stunText}
                  onChange={(e) => setStunText(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">
                  Servidores TURN (Metered / OpenRelay / coturn — um por linha)
                </span>
                <textarea
                  rows={3}
                  placeholder={'turn:global.relay.metered.ca:80\nturns:global.relay.metered.ca:443?transport=tcp'}
                  value={turnText}
                  onChange={(e) => setTurnText(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#cfc6b6]">Usuário TURN (sem segredos no código)</span>
                  <input
                    type="text"
                    value={turnUser}
                    onChange={(e) => setTurnUser(e.target.value)}
                    placeholder="username"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#cfc6b6]">Credencial / Senha TURN</span>
                  <input
                    type="password"
                    value={turnCred}
                    onChange={(e) => setTurnCred(e.target.value)}
                    placeholder="credential"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                  />
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] disabled:opacity-60 text-[#090807] rounded-sm cursor-pointer"
                >
                  Salvar Configuração de Rede
                </button>
              </div>
            </form>
          )}

          {/* TAB: LOGS / DIAGNÓSTICO ICE */}
          {tab === 'logs' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#e6c678] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" /> Conexões WebRTC ativas
                </p>
                {Object.keys(statsMap).length === 0 ? (
                  <p className="text-xs text-[#8f8575]">Nenhuma conexão peer ativa no momento.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {Object.entries(statsMap).map(([k, s]) => (
                      <div key={k} className="p-2.5 bg-[#090807] border border-[#c9a14a]/20 rounded-sm text-[11px] font-mono space-y-0.5">
                        <p className="text-[#e6c678]">
                          [{s.channelKind}] {s.peerUid.slice(0, 12)}
                        </p>
                        <p className="text-[#f2ece1]">
                          ICE: {s.iceState} • Conn: {s.connectionState}
                        </p>
                        <p className="text-[#cfc6b6]">
                          Candidate: <strong>{s.candidateType}</strong> • Codec: <strong>{s.codec}</strong>
                        </p>
                        <p className="text-[#9c9282]">
                          {s.width}×{s.height} @ {s.fps}fps • {s.bitrateKbps} kbps • Perda: {s.packetsLost} • RTT: {s.rttMs}ms
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#cfc6b6]">Histórico de Eventos ICE (últimos 80)</p>
                <div className="max-h-60 overflow-y-auto bg-[#090807] border border-[#c9a14a]/15 rounded-sm p-2 space-y-1 font-mono text-[11px]">
                  {iceLogs.length === 0 ? (
                    <p className="text-[#8f8575] p-2">Sem logs registrados ainda.</p>
                  ) : (
                    iceLogs.map((log) => (
                      <div key={log.id} className="border-b border-white/5 pb-1 text-[#cfc6b6]">
                        <span className="text-[#8f8575]">
                          {new Date(log.ts).toLocaleTimeString('pt-BR')}
                        </span>{' '}
                        <span className="text-[#e6c678]">[{log.channelKind}:{log.event}]</span>{' '}
                        <span>{log.detail}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB: REGRAS RTDB */}
          {tab === 'regras' && (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="text-xs text-[#cfc6b6] space-y-1">
                  <p className="font-medium text-[#f2ece1]">
                    Regras de Segurança — Firebase Realtime Database
                  </p>
                  <p className="text-[11px] text-[#9c9282]">
                    Cole este JSON na aba <strong>Realtime Database → Regras</strong> do Console Firebase. Exige conta verificada, valida o admin e bloqueia payloads de mídia em base64.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyRules}
                  className="px-3 py-1.5 text-xs bg-[#1d1813] hover:bg-[#2a221b] border border-[#c9a14a]/35 text-[#e6c678] rounded-sm cursor-pointer inline-flex items-center gap-1.5 shrink-0"
                >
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
