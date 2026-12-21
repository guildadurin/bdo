import { AnimatePresence, motion } from 'framer-motion';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { LogIn, Send, Smile, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  CHAT_EMOTICONS,
  GUILD_ASSETS,
  VALIDATION_LIMITS,
  formatShortDate,
  normalizeRank,
  type ChatChannel,
  type ChatMessageRecord,
} from '../lib/guildData';
import { OrnateFrame } from './OrnateFrame';

const CHANNELS: { id: ChatChannel; label: string; description: string }[] = [
  { id: 'geral', label: 'Salão Geral', description: 'Conversas livres, dúvidas e encontros da guilda' },
  { id: 'nodewar', label: 'Node War', description: 'Coordenação tática, alertas e defesas de forte' },
  { id: 'comercio', label: 'Comércio', description: 'Alquimia, caravelas, trocas e grupos PvE' },
];

export function TavernaPage() {
  const { user, authReady, isAdmin, signingIn, signInWithGoogle, familyName, setFamilyName } = useAuth();
  const { general, pages, resolveUrl } = useSiteContent();
  const [tavernaBg, setTavernaBg] = useState<string>(() =>
    resolveUrl(general.tavernaBgUrl, GUILD_ASSETS.eventBanquet)
  );
  const [channel, setChannel] = useState<ChatChannel>('geral');
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [showEmotes, setShowEmotes] = useState(false);
  const [editingFamily, setEditingFamily] = useState(false);
  const [familyDraft, setFamilyDraft] = useState(familyName);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTavernaBg(resolveUrl(general.tavernaBgUrl, GUILD_ASSETS.eventBanquet));
  }, [general.tavernaBgUrl, resolveUrl]);

  useEffect(() => {
    setFamilyDraft(familyName);
  }, [familyName]);

  useEffect(() => {
    if (!authReady || !user) {
      setMessages([]);
      return;
    }

    setLoading(true);
    const path = 'chatMessages';
    const liveQuery = query(
      collection(db, path),
      where('channel', '==', channel),
      limit(80)
    );

    const unsubscribe = onSnapshot(
      liveQuery,
      (snapshot) => {
        const list: ChatMessageRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            channel: (data.channel as ChatChannel) ?? channel,
            text: String(data.text ?? ''),
            authorUid: String(data.authorUid ?? ''),
            authorName: String(data.authorName ?? 'Aventureiro'),
            authorFamily: String(data.authorFamily ?? 'Durin'),
            authorRank: normalizeRank(data.authorRank),
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : null,
          };
        });
        list.sort((a, b) => {
          const ta = a.createdAt?.getTime() ?? Date.now();
          const tb = b.createdAt?.getTime() ?? Date.now();
          return ta - tb;
        });
        setMessages(list);
        setLoading(false);
        window.requestAnimationFrame(() => {
          endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        });
      },
      (error) => {
        setLoading(false);
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return unsubscribe;
  }, [authReady, user, channel]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user || sending) return;
    setSendError(null);

    const text = draft.trim();
    if (text.length < VALIDATION_LIMITS.chatTextMin || text.length > VALIDATION_LIMITS.chatTextMax) {
      setSendError('A mensagem deve ter entre 1 e 500 caracteres.');
      return;
    }

    const cleanFamily = (familyName.trim() || 'Aventureiro').slice(0, 40);
    const cleanName = (user.displayName ?? cleanFamily).slice(0, 60);

    setSending(true);
    try {
      await addDoc(collection(db, 'chatMessages'), {
        channel,
        text,
        authorUid: user.uid,
        authorName: cleanName,
        authorFamily: cleanFamily,
        authorRank: isAdmin ? 'Mestre' : 'Membro',
        createdAt: serverTimestamp(),
      });
      setDraft('');
      setShowEmotes(false);
      audioEngine.playSfx('send');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'chatMessages');
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (msg: ChatMessageRecord) => {
    if (!user || (!isAdmin && msg.authorUid !== user.uid)) return;
    try {
      await deleteDoc(doc(db, 'chatMessages', msg.id));
      audioEngine.playSfx('click');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `chatMessages/${msg.id}`);
    }
  };

  const appendEmote = (code: string) => {
    audioEngine.playSfx('click');
    setDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${code} `.slice(0, 500));
  };

  const activeChannelMeta = CHANNELS.find((c) => c.id === channel) ?? CHANNELS[0];

  return (
    <section className="relative z-10 max-w-[1160px] mx-auto px-5 md:px-8 py-12 md:py-16">
      <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
            {pages.tavernaEyebrow}
          </p>
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-2">
            {pages.tavernaTitle}
          </h1>
          <p className="text-sm text-[#bfb5a5]">
            {pages.tavernaSubtitle}
          </p>
        </div>

        {user && (
          <div className="flex items-center gap-2 text-xs">
            {editingFamily ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setFamilyName(familyDraft.trim() || 'Aventureiro');
                  setEditingFamily(false);
                  audioEngine.playSfx('confirm');
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  maxLength={40}
                  value={familyDraft}
                  onChange={(e) => setFamilyDraft(e.target.value)}
                  className="px-2.5 py-1.5 bg-[#0c0a08] border border-[#c9a14a]/35 text-xs text-[#f2ece1] w-36"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 bg-[#c9a14a] text-[#090807] font-semibold cursor-pointer"
                >
                  Salvar
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playSfx('click');
                  setEditingFamily(true);
                }}
                className="px-3 py-1.5 border border-[#c9a14a]/28 text-[#cfc6b6] hover:border-[#c9a14a] hover:text-[#e6c678] transition-colors cursor-pointer"
              >
                Família: <span className="text-[#e6c678]">{familyName || 'Definir'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      <OrnateFrame className="overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[580px]">
        {/* Channel Sidebar */}
        <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#c9a14a]/20 bg-[#100e0b] p-5 flex flex-col justify-between gap-6">
          <div>
            <p className="text-xs text-[#c9a14a] mb-3 tracking-wide">Canais da Guilda</p>
            <div className="flex lg:flex-col gap-1.5 overflow-x-auto">
              {CHANNELS.map((item) => {
                const active = channel === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      audioEngine.playSfx('nav');
                      setChannel(item.id);
                    }}
                    className={`text-left px-3.5 py-3 transition-colors cursor-pointer shrink-0 lg:w-full border ${
                      active
                        ? 'bg-[#c9a14a]/14 border-[#c9a14a]/45 text-[#f2ece1]'
                        : 'border-transparent text-[#a69c8c] hover:text-[#f2ece1] hover:bg-white/[0.03]'
                    }`}
                  >
                    <p className="text-sm font-medium whitespace-nowrap">{item.label}</p>
                    <p className="hidden lg:block text-xs text-[#8c8273] mt-0.5 leading-snug">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hidden lg:block pt-5 border-t border-[#c9a14a]/14">
            <p className="text-xs text-[#a69c8c] leading-relaxed">
              {pages.tavernaNote}
            </p>
          </div>
        </aside>

        {/* Main Chat Area */}
        <div className="lg:col-span-9 flex flex-col bg-[#13100d] h-[580px] lg:h-[620px]">
          {/* Channel Header */}
          <div className="px-6 py-4 border-b border-[#c9a14a]/18 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#f2ece1]">
                {activeChannelMeta.label}
              </h2>
              <p className="text-xs text-[#a69c8c]">{activeChannelMeta.description}</p>
            </div>
            {user && (
              <span className="text-xs font-mono tabular-nums text-[#a69c8c]">
                {messages.length} mensagens
              </span>
            )}
          </div>

          {!user ? (
            <div className="relative flex-1 flex flex-col items-center justify-center p-8 text-center overflow-hidden">
              <img
                src={tavernaBg}
                alt="Salão da Taverna Durin"
                referrerPolicy="no-referrer"
                onError={() => {
                  if (tavernaBg !== GUILD_ASSETS.eventBanquet) {
                    setTavernaBg(GUILD_ASSETS.eventBanquet);
                  }
                }}
                className="absolute inset-0 w-full h-full object-cover opacity-22 pointer-events-none"
              />
              <div className="relative z-10 max-w-md">
                <h3 className="font-display text-2xl font-semibold text-[#f2ece1] mb-3">
                  Entre na Taverna para conversar
                </h3>
                <p className="text-sm text-[#cfc6b6] leading-relaxed mb-6">
                  O chat em tempo real e o histórico completo dos canais estão disponíveis
                  para membros autenticados com Google.
                </p>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => {
                    audioEngine.playSfx('click');
                    void signInWithGoogle();
                  }}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {signingIn ? 'Entrando...' : 'Entrar com Google'}
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Messages Stream */}
              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
                {loading ? (
                  <div className="h-full flex items-center justify-center text-sm text-[#a69c8c]">
                    Sincronizando histórico da Taverna...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6">
                    <p className="font-display text-lg text-[#f2ece1] mb-1.5">
                      O salão está silencioso
                    </p>
                    <p className="text-sm text-[#a69c8c]">
                      Envie a primeira mensagem em {activeChannelMeta.label}.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.authorUid === user.uid;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <div className="flex items-center gap-2 text-[11px] mb-1 px-1">
                          <span className="font-medium text-[#e6c678]">
                            {msg.authorFamily}
                          </span>
                          <span className="text-[#847a6b]">·</span>
                          <span className="text-[#a69c8c]">{msg.authorRank}</span>
                          <span className="text-[#847a6b]">·</span>
                          <span className="font-mono text-[#847a6b] tabular-nums">
                            {formatShortDate(msg.createdAt)}
                          </span>
                        </div>
                        <div
                          className={`group relative max-w-[82%] px-4 py-2.5 text-sm leading-relaxed border ${
                            isMine
                              ? 'bg-[#c9a14a]/14 border-[#c9a14a]/35 text-[#f5efe4]'
                              : 'bg-[#1a1612] border-[#c9a14a]/16 text-[#e4dccd]'
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                          {(isMine || isAdmin) && (
                            <button
                              type="button"
                              aria-label="Remover mensagem"
                              onClick={() => void handleDeleteMessage(msg)}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 absolute -top-2.5 -right-2.5 p-1 bg-[#14110d] border border-[#9e2424]/60 text-[#e07a7a] transition-opacity cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              {/* Emote Popover */}
              <AnimatePresence>
                {showEmotes && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={{ duration: 0.15 }}
                    className="mx-5 mb-2 p-3 bg-[#100e0b] border border-[#c9a14a]/30 grid grid-cols-4 sm:grid-cols-8 gap-1.5"
                  >
                    {CHAT_EMOTICONS.map((emote) => (
                      <button
                        key={emote.label}
                        type="button"
                        title={emote.label}
                        onClick={() => appendEmote(emote.code)}
                        className="h-9 flex items-center justify-center text-lg hover:bg-[#c9a14a]/18 transition-colors cursor-pointer"
                      >
                        {emote.code}
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Composer */}
              <form
                onSubmit={(e) => void handleSend(e)}
                className="p-4 border-t border-[#c9a14a]/18 bg-[#100e0b]"
              >
                {sendError && (
                  <p className="text-xs text-[#e07a7a] mb-2">{sendError}</p>
                )}
                <div className="flex items-end gap-2.5">
                  <button
                    type="button"
                    aria-label="Emoticons temáticos"
                    onClick={() => {
                      audioEngine.playSfx('click');
                      setShowEmotes((prev) => !prev);
                    }}
                    className={`h-11 w-11 shrink-0 flex items-center justify-center border transition-colors cursor-pointer ${
                      showEmotes
                        ? 'border-[#c9a14a] text-[#e6c678] bg-[#c9a14a]/12'
                        : 'border-[#c9a14a]/26 text-[#a69c8c] hover:text-[#e6c678]'
                    }`}
                  >
                    <Smile className="w-5 h-5" />
                  </button>

                  <textarea
                    rows={1}
                    maxLength={500}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={`Escreva em ${activeChannelMeta.label}...`}
                    className="flex-1 px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/26 text-sm text-[#f2ece1] placeholder:text-[#7e7566] resize-none max-h-28 focus:border-[#c9a14a]"
                  />

                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    aria-label="Enviar mensagem"
                    className="h-11 px-5 shrink-0 inline-flex items-center gap-2 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-45"
                  >
                    <Send className="w-4 h-4" />
                    <span className="hidden sm:inline">Enviar</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </OrnateFrame>
    </section>
  );
}
