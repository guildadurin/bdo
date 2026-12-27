import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  Clock,
  ImageOff,
  Loader2,
  LogOut,
  MessageSquareOff,
  MicOff,
  Moon,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AfkPresenceRecord, UserProfileRecord } from '../lib/guildData';
import { AvatarCircle } from './AuditoriumRoom';

function formatElapsedAfk(joinedAt?: Date | null, nowMs = Date.now()): string {
  if (!joinedAt) return 'Agora';
  const diffSec = Math.max(0, Math.floor((nowMs - joinedAt.getTime()) / 1000));
  if (diffSec < 60) return 'Agora';
  const totalMin = Math.floor(diffSec / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function AfkRoom({
  participants,
  profiles,
  onNotice,
}: {
  participants: AfkPresenceRecord[];
  profiles: Record<string, UserProfileRecord>;
  onNotice?: (type: 'ok' | 'err', text: string) => void;
}) {
  const { user, isAdmin, familyName } = useAuth();
  const [updating, setUpdating] = useState(false);
  const [removingUid, setRemovingUid] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const myUid = user?.uid ?? '';
  const isMeAfk = useMemo(
    () => Boolean(myUid && participants.some((p) => p.participantUid === myUid)),
    [myUid, participants]
  );
  const isMeAfkRef = useRef(isMeAfk);
  isMeAfkRef.current = isMeAfk;

  const myProfile = myUid ? profiles[myUid] : undefined;
  const myDisplayName = (myProfile?.displayName || user?.displayName || familyName || 'Membro').slice(0, 60);
  const myFamilyName = (myProfile?.familyName || familyName || user?.displayName || 'Membro').slice(0, 40);

  // Refresh elapsed AFK labels gently every 30s (client-side only, zero Firestore reads)
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Clean up AFK presence if the user closes the tab
  useEffect(() => {
    const onBeforeUnload = () => {
      if (isMeAfkRef.current && myUid) {
        void deleteDoc(doc(db, 'afkPresence', myUid)).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [myUid]);

  const handleEnterAfk = async () => {
    if (!user || updating || isMeAfk) return;
    setUpdating(true);
    try {
      await setDoc(doc(db, 'afkPresence', user.uid), {
        participantUid: user.uid,
        room: 'afk',
        displayName: myDisplayName,
        familyName: myFamilyName,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      audioEngine.playSfx('confirm');
      onNotice?.('ok', 'Você entrou na sala Jogador AFK.');
    } catch (err) {
      onNotice?.('err', 'Não foi possível entrar na sala Jogador AFK.');
      handleFirestoreError(err, OperationType.WRITE, `afkPresence/${user.uid}`);
    } finally {
      setUpdating(false);
    }
  };

  const handleLeaveAfk = async () => {
    if (!user || updating || !isMeAfk) return;
    setUpdating(true);
    try {
      await deleteDoc(doc(db, 'afkPresence', user.uid));
      audioEngine.playSfx('click');
      onNotice?.('ok', 'Você saiu da sala Jogador AFK.');
    } catch (err) {
      onNotice?.('err', 'Não foi possível sair da sala Jogador AFK.');
      handleFirestoreError(err, OperationType.DELETE, `afkPresence/${user.uid}`);
    } finally {
      setUpdating(false);
    }
  };

  const handleAdminRemove = async (targetUid: string) => {
    if (!isAdmin || !targetUid) return;
    setRemovingUid(targetUid);
    try {
      await deleteDoc(doc(db, 'afkPresence', targetUid));
      audioEngine.playSfx('click');
      onNotice?.('ok', 'Membro removido da sala Jogador AFK.');
    } catch (err) {
      onNotice?.('err', 'Não foi possível remover o membro.');
      handleFirestoreError(err, OperationType.DELETE, `afkPresence/${targetUid}`);
    } finally {
      setRemovingUid(null);
    }
  };

  const orderedParticipants = useMemo(() => {
    return [...participants].sort((a, b) => {
      if (a.participantUid === myUid) return -1;
      if (b.participantUid === myUid) return 1;
      const ta = a.joinedAt ? a.joinedAt.getTime() : 0;
      const tb = b.joinedAt ? b.joinedAt.getTime() : 0;
      return ta - tb;
    });
  }, [participants, myUid]);

  return (
    <div className="flex flex-col flex-1 min-h-[580px] bg-[#090807]">
      {/* Header */}
      <div className="px-4 md:px-6 py-3.5 border-b border-[#c9a14a]/18 bg-[#100e0b] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-display text-lg font-semibold text-[#f2ece1]">
              Jogador AFK — Ausência Temporária
            </h2>
            {participants.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#bfb5a5] tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-[#c9a14a]/70" />
                {participants.length}{' '}
                {participants.length === 1 ? 'ausente' : 'ausentes'}
              </span>
            )}
          </div>
          <p className="text-xs text-[#9c9282] mt-0.5">
            Sala silenciosa destinada a jogadores temporariamente ausentes do teclado.
          </p>
        </div>

        <div className="shrink-0">
          {isMeAfk ? (
            <button
              type="button"
              disabled={updating}
              onClick={() => void handleLeaveAfk()}
              className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/45 text-[#e6c678] text-xs font-semibold hover:border-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {updating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogOut className="w-3.5 h-3.5" />
              )}
              Sair de AFK
            </button>
          ) : (
            <button
              type="button"
              disabled={updating}
              onClick={() => void handleEnterAfk()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {updating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
              Entrar em AFK
            </button>
          )}
        </div>
      </div>

      {/* Silent Room Rules Bar */}
      <div className="px-4 md:px-6 py-3 border-b border-[#c9a14a]/16 bg-[#0b0907] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#9c9282]">
        <span className="inline-flex items-center gap-1.5">
          <MicOff className="w-3.5 h-3.5 text-[#c9a14a]/80 shrink-0" />
          Áudio desativado
        </span>
        <span className="inline-flex items-center gap-1.5">
          <MessageSquareOff className="w-3.5 h-3.5 text-[#c9a14a]/80 shrink-0" />
          Mensagens desativadas
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ImageOff className="w-3.5 h-3.5 text-[#c9a14a]/80 shrink-0" />
          Imagens desativadas
        </span>
      </div>

      {/* Silent Presence Stage */}
      <div className="flex-1 px-4 md:px-6 py-8">
        {orderedParticipants.length === 0 ? (
          <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-4">
            <div className="w-14 h-14 border border-[#c9a14a]/30 bg-[#120f0b] flex items-center justify-center">
              <Moon className="w-7 h-7 text-[#c9a14a]" />
            </div>
            <div className="space-y-1.5">
              <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                Nenhum jogador em AFK
              </p>
              <p className="text-sm text-[#9c9282]">
                Precisa se ausentar por alguns instantes? Entre nesta sala para avisar a guilda sem microfone, chat ou envio de imagens.
              </p>
            </div>
            <button
              type="button"
              disabled={updating}
              onClick={() => void handleEnterAfk()}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {updating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
              Entrar em AFK
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between text-xs text-[#a69c8c]">
              <span>Membros ausentes temporariamente</span>
              <span className="tabular-nums text-[#e6c678]">
                {orderedParticipants.length}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {orderedParticipants.map((p) => {
                const pProfile = profiles[p.participantUid];
                const isMe = p.participantUid === myUid;
                const pName = pProfile?.familyName || p.familyName || p.displayName;
                const pAvatar =
                  pProfile?.avatarDataUrl || (isMe ? user?.photoURL || undefined : undefined);

                return (
                  <div
                    key={p.participantUid}
                    className={`flex items-center justify-between gap-3 p-3.5 border bg-[#110f0c] ${
                      isMe ? 'border-[#c9a14a]/50' : 'border-[#c9a14a]/18'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarCircle
                        src={pAvatar}
                        name={pName}
                        size="md"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#f2ece1] truncate">
                          {pName}
                          {isMe ? ' (você)' : ''}
                        </p>
                        <p className="text-[11px] text-[#8f8574] flex items-center gap-1.5 tabular-nums mt-0.5">
                          <Clock className="w-3 h-3 shrink-0 text-[#c9a14a]/80" />
                          <span>Ausente · {formatElapsedAfk(p.joinedAt, nowMs)}</span>
                        </p>
                      </div>
                    </div>

                    {isAdmin && !isMe && (
                      <button
                        type="button"
                        disabled={removingUid === p.participantUid}
                        onClick={() => void handleAdminRemove(p.participantUid)}
                        title="Remover da sala AFK"
                        aria-label={`Remover ${pName} da sala AFK`}
                        className="w-8 h-8 shrink-0 border border-[#c9a14a]/18 text-[#9c9282] hover:text-[#f09a9a] hover:border-[#9e2424]/55 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {removingUid === p.participantUid ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Notice */}
      <div className="mt-auto px-4 md:px-6 py-3.5 border-t border-[#c9a14a]/20 bg-[#100e0b] text-xs text-[#8f8574] flex flex-wrap items-center justify-between gap-2">
        <span>
          Nenhuma comunicação por áudio, texto ou imagem é permitida nesta sala.
        </span>
        <span className="text-[#c9a14a]">
          {isMeAfk ? 'Status atual: AFK' : 'Somente presença silenciosa'}
        </span>
      </div>
    </div>
  );
}
