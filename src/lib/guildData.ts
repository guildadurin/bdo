export type GuildPage = 'inicio' | 'membros' | 'eventos' | 'forum' | 'regras' | 'taverna' | 'streamers' | 'streaming' | 'recrutamento' | 'admin';

export type MemberRank = 'Mestre' | 'Assistente' | 'Conselheiro' | 'Oficial' | 'Membro' | 'Recruta';
export type PlayFocus = 'PvP' | 'PvE' | 'Lifeskill' | 'Híbrido';
export type ApplicationStatus = 'pendente' | 'entrevista' | 'aprovado' | 'recusado';
export type ChatChannel = 'geral' | 'nodewar' | 'comercio';
export type EventCategory = 'Node War' | 'Chefe Mundial' | 'Expedição Marítima' | 'Encontro' | 'Sorteio' | 'Jogador Destaque';

export function normalizeEventCategory(raw: unknown): EventCategory {
  const val = String(raw ?? '').trim();
  if (val === 'Jogador Destaque do Mês' || val === 'Jogador Destaque') return 'Jogador Destaque';
  if (val === 'Chefe Mundial') return 'Chefe Mundial';
  if (val === 'Expedição Marítima') return 'Expedição Marítima';
  if (val === 'Encontro') return 'Encontro';
  if (val === 'Sorteio') return 'Sorteio';
  return 'Node War';
}
export type EventImageKey = 'node_war' | 'garmoth' | 'vell' | 'banquet' | 'fortress';
export type ForumCategory = 'Avisos' | 'Builds e Dúvidas' | 'Organizar Grupos' | 'Comunidade';

export const FORUM_CATEGORIES: ForumCategory[] = [
  'Avisos',
  'Builds e Dúvidas',
  'Organizar Grupos',
  'Comunidade',
];

export const FORUM_CATEGORY_DESCRIPTIONS: Record<ForumCategory, string> = {
  Avisos: 'Comunicados oficiais, escalas de guerra e decretos da liderança',
  'Builds e Dúvidas': 'Dúvidas de classes, cristais, equipamentos e progressão no BDO',
  'Organizar Grupos': 'Monte PTs para grind, Atoraxxion, chefes mundiais e expedições',
  Comunidade: 'Discussões livres, dicas, eventos e interação entre famílias',
};

export interface ForumTopicRecord {
  id: string;
  title: string;
  content: string;
  category: ForumCategory;
  authorUid: string;
  authorName: string;
  authorFamily: string;
  authorRank: MemberRank;
  bdoClass?: string;
  groupSize?: number;
  schedule?: string;
  isPinned: boolean;
  isLocked: boolean;
  repliesCount: number;
  isPublic: boolean;
  createdAt?: Date | null;
  updatedAt?: Date | null;
}

export interface ForumReplyRecord {
  id: string;
  topicId: string;
  text: string;
  authorUid: string;
  authorName: string;
  authorFamily: string;
  authorRank: MemberRank;
  createdAt?: Date | null;
}

export type StreamerTier = 'parceiro' | 'indicado';
export type StreamerPlatform = 'Twitch' | 'YouTube' | 'Kick' | 'Outra';

export const STREAMER_PLATFORMS: StreamerPlatform[] = ['Twitch', 'YouTube', 'Kick', 'Outra'];

export interface StreamerRecord {
  id: string;
  name: string;
  familyName?: string;
  tier: StreamerTier;
  platform: StreamerPlatform;
  channelUrl: string;
  description: string;
  schedule?: string;
  bdoClass?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  order: number;
  isPublic: boolean;
  updatedBy?: string;
  updatedAt?: Date | null;
}

export function sanitizeExternalUrl(raw: string | undefined | null): string {
  const clean = (raw ?? '').trim();
  if (!clean) return '';
  if (clean.startsWith('https://') || clean.startsWith('http://')) {
    return clean;
  }
  return '';
}

export type StreamingRoomId = 'sala-1' | 'sala-2' | 'sala-3' | 'auditorio';
export type StreamQuality = 'auto' | '720p' | '1080p';
export type StreamViewerStatus = 'waiting' | 'offering' | 'answered' | 'connected';

export interface StreamingRoomMeta {
  id: StreamingRoomId;
  label: string;
  subtitle: string;
  description: string;
}

export const STREAMING_ROOMS: StreamingRoomMeta[] = [
  {
    id: 'sala-1',
    label: 'Sala 1',
    subtitle: 'Guerra de Nós & Estratégia',
    description: 'Transmissão de tela para chamadas táticas, revisão de VODs e liderança de cerco.',
  },
  {
    id: 'sala-2',
    label: 'Sala 2',
    subtitle: 'PvE, Grind & Comunidade',
    description: 'Compartilhe sessões de grind, builds, chefes mundiais e encontros da irmandade.',
  },
  {
    id: 'sala-3',
    label: 'Sala 3',
    subtitle: 'Conteúdos Diversos',
    description: 'Espaço livre para transmissões variadas, outros jogos, tutoriais e bate-papo com a guilda.',
  },
];

export const AUDITORIUM_ROOM_META: StreamingRoomMeta = {
  id: 'auditorio',
  label: 'Auditório',
  subtitle: 'Transmissão, Áudio, Imagens e Texto',
  description:
    'Transmissão de tela no padrão Discord Web integrada ao canal de áudio, imagens e bate-papo da guilda.',
};

export const ALL_STREAMING_ROOMS: StreamingRoomMeta[] = [
  ...STREAMING_ROOMS,
  AUDITORIUM_ROOM_META,
];

export type StreamingChannelSelection = StreamingRoomId | 'afk';

export interface AfkPresenceRecord {
  participantUid: string;
  room: 'afk';
  displayName: string;
  familyName: string;
  joinedAt?: Date | null;
  updatedAt?: Date | null;
}

export interface StreamingRoomPresenceRecord {
  participantUid: string;
  roomId: StreamingRoomId;
  role: 'broadcaster' | 'viewer';
  displayName: string;
  familyName: string;
  joinedAt?: Date | null;
  updatedAt?: Date | null;
}

export interface UserProfileRecord {
  userId: string;
  displayName: string;
  familyName: string;
  avatarDataUrl?: string;
  isPublic: boolean;
  updatedAt?: Date | null;
}

export interface AuditoriumMessageRecord {
  id: string;
  room: 'auditorio';
  authorUid: string;
  authorName: string;
  authorFamily: string;
  text: string;
  mediaId?: string;
  mediaWidth?: number;
  mediaHeight?: number;
  createdAt?: Date | null;
  expiresAt?: Date | null;
}

export interface AuditoriumVoiceRecord {
  participantUid: string;
  room: 'auditorio';
  displayName: string;
  familyName: string;
  muted: boolean;
  deafened: boolean;
  sessionId: string;
  joinedAt?: Date | null;
  updatedAt?: Date | null;
}

export const STREAM_QUALITY_OPTIONS: {
  id: StreamQuality;
  label: string;
  shortLabel: string;
  detail: string;
  width?: number;
  height?: number;
  frameRate?: number;
  maxBitrate?: number;
}[] = [
  {
    id: 'auto',
    label: 'Automático',
    shortLabel: 'Automático',
    detail: 'Ajuste dinâmico conforme a conexão',
  },
  {
    id: '720p',
    label: '720p HD',
    shortLabel: '720p',
    detail: '1280 × 720 · 30 fps · Equilibrado',
    width: 1280,
    height: 720,
    frameRate: 30,
    maxBitrate: 2_500_000,
  },
  {
    id: '1080p',
    label: '1080p Alta Qualidade',
    shortLabel: '1080p',
    detail: '1920 × 1080 · 60 fps · Alta nitidez',
    width: 1920,
    height: 1080,
    frameRate: 60,
    maxBitrate: 6_000_000,
  },
];

export interface StreamingRoomRecord {
  roomId: StreamingRoomId;
  label: string;
  subtitle: string;
  isLive: boolean;
  broadcasterUid: string;
  broadcasterName: string;
  broadcasterFamily: string;
  quality: StreamQuality;
  hasAudio: boolean;
  hasMic: boolean;
  streamTitle: string;
  sessionId: string;
  viewerCount: number;
  isPublic: boolean;
  updatedAt?: Date | null;
}

export interface StreamingViewerRecord {
  viewerUid: string;
  broadcasterUid: string;
  viewerName: string;
  viewerFamily: string;
  sessionId: string;
  preferredQuality: StreamQuality;
  status: StreamViewerStatus;
  offerSdp?: string;
  answerSdp?: string;
  joinedAt?: Date | null;
  updatedAt?: Date | null;
}

export const ADMIN_EMAIL = 'reivarcanplay@gmail.com';

export const GUILD_ASSETS = {
  crest: '/assets/aistudio/Gemini_Generated_Image_fscntrfscntrfscn_a18172ba.jpg',
  heroFortress: '/src/assets/images/durin_hero_fortress_1797863210881.jpg',
  eventNodeWar: '/src/assets/images/event_node_war_1797863210607.jpg',
  eventGarmoth: '/src/assets/images/event_garmoth_raid_1797863209565.jpg',
  eventVell: '/src/assets/images/event_vell_ocean_1797863212636.jpg',
  eventBanquet: '/src/assets/images/event_guild_banquet_1797863211701.jpg',
  guildBenefits: '/src/assets/images/guild_benefits_treasury_1798314981733.jpg',
} as const;

export const EVENT_IMAGE_MAP: Record<EventImageKey, string> = {
  node_war: GUILD_ASSETS.eventNodeWar,
  garmoth: GUILD_ASSETS.eventGarmoth,
  vell: GUILD_ASSETS.eventVell,
  banquet: GUILD_ASSETS.eventBanquet,
  fortress: GUILD_ASSETS.heroFortress,
};

export const BDO_CLASSES = [
  'Guerreiro',
  'Caçadora',
  'Feiticeira',
  'Berserker',
  'Domadora',
  'Musah',
  'Maehwa',
  'Valquíria',
  'Kunoichi',
  'Ninja',
  'Mago',
  'Bruxa',
  'Lutador',
  'Mística',
  'Lahn',
  'Arqueiro',
  'Cavaleira das Trevas',
  'Shai',
  'Guardiã',
  'Hashashin',
  'Nova',
  'Sage',
  'Corsária',
  'Drakania',
  'Wu-Sa',
  'Me-Gu',
  'Erudita',
  'Do-Sa',
  'Deadeye',
  'Wukong',
  'Serafim',
  'Agent',
] as const;

export const CHAT_EMOTICONS = [
  { code: '🐉', label: 'Dragão Durin' },
  { code: '⚔️', label: 'Espadas' },
  { code: '🛡️', label: 'Escudo' },
  { code: '👑', label: 'Coroa' },
  { code: '🔥', label: 'Brasa' },
  { code: '🍺', label: 'Caneca da Taverna' },
  { code: '🏰', label: 'Fortaleza' },
  { code: '🐎', label: 'Corcel' },
  { code: '💀', label: 'Ceifador' },
  { code: '💎', label: 'Relíquia' },
  { code: '🏹', label: 'Aljava' },
  { code: '🪓', label: 'Machado' },
  { code: '⚓', label: 'Galeão' },
  { code: '⏳', label: 'Ampulheta' },
  { code: '📜', label: 'Pergaminho' },
  { code: '🪙', label: 'Ouro' },
] as const;

export interface GuildMemberRecord {
  id: string;
  ownerUid: string;
  familyName: string;
  characterName: string;
  bdoClass: string;
  rank: MemberRank;
  ap: number;
  aap: number;
  dp: number;
  gs: number;
  focus: PlayFocus;
  bio?: string;
  avatarUrl?: string;
  isPublic: boolean;
  updatedAt?: Date | null;
  isLocalBaseline?: boolean;
}

export const LEADERSHIP_RANKS: MemberRank[] = ['Mestre', 'Assistente', 'Conselheiro', 'Oficial'];

export function isLeadershipRank(rank: MemberRank): boolean {
  return (
    rank === 'Mestre' ||
    rank === 'Assistente' ||
    rank === 'Conselheiro' ||
    rank === 'Oficial'
  );
}

export interface RecruitmentAppRecord {
  id: string;
  ownerUid: string;
  familyName: string;
  characterName: string;
  discordHandle: string;
  bdoClass: string;
  ap: number;
  aap: number;
  dp: number;
  gs: number;
  focus: PlayFocus;
  availability: string;
  motivation: string;
  status: ApplicationStatus;
  officerNote?: string;
  createdAt?: Date | null;
  updatedAt?: Date | null;
}

export interface GuildEventRecord {
  id: string;
  authorUid: string;
  title: string;
  category: EventCategory;
  eventDate: string;
  location: string;
  summary: string;
  participantsCount: number;
  imageKey: EventImageKey;
  imageUrl?: string;
  sceneLabel?: string;
  isPublic: boolean;
  createdAt?: Date | null;
  isLocalBaseline?: boolean;
}

export interface EventAlbumPhotoRecord {
  id: string;
  title: string;
  caption: string;
  photoDate?: string;
  category?: EventCategory;
  imageRef: string;
  mediaId?: string;
  order: number;
  isPublic: boolean;
  updatedAt?: Date | null;
}

export const EVENT_SCENE_LABELS: Record<EventImageKey, string> = {
  node_war: 'Cerco e Guerra de Nós',
  garmoth: 'Dragão Carmesim Garmoth',
  vell: 'Frota Oceânica Vell',
  banquet: 'Salão da Guerra em Heidel',
  fortress: 'Fortaleza Durin',
};

export function getEventSceneLabel(
  evt: Pick<GuildEventRecord, 'imageKey' | 'sceneLabel'>
): string {
  const custom = evt.sceneLabel?.trim();
  if (custom) return custom;
  return EVENT_SCENE_LABELS[evt.imageKey] ?? 'Cerco e Guerra de Nós';
}

export interface ChatMessageRecord {
  id: string;
  channel: ChatChannel;
  text: string;
  authorUid: string;
  authorName: string;
  authorFamily: string;
  authorRank: MemberRank;
  createdAt?: Date | null;
}

export const BASELINE_MEMBERS: Omit<GuildMemberRecord, 'ownerUid' | 'updatedAt'>[] = [
  {
    id: 'durin-lider-kaldor',
    familyName: 'ForjaRubra',
    characterName: 'KaldorDurin',
    bdoClass: 'Guerreiro',
    rank: 'Mestre',
    ap: 321,
    aap: 326,
    dp: 422,
    gs: 748,
    focus: 'PvP',
    bio: 'Comandante de cerco e fundador da Guilda Durin. Lidera as formações de Guerra de Nós e diplomacia entre alianças.',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'durin-oficial-nyra',
    familyName: 'CinzaEterna',
    characterName: 'NyraValen',
    bdoClass: 'Drakania',
    rank: 'Oficial',
    ap: 318,
    aap: 321,
    dp: 416,
    gs: 737,
    focus: 'PvP',
    bio: 'Shotcaller nas frentes de flanco e responsável por avaliações táticas de recrutamento.',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'durin-oficial-torin',
    familyName: 'EscudoNegro',
    characterName: 'TorinBravura',
    bdoClass: 'Guardiã',
    rank: 'Oficial',
    ap: 310,
    aap: 315,
    dp: 428,
    gs: 743,
    focus: 'Híbrido',
    bio: 'Organiza expedições ao Vell, Garmoth de guilda e defesa do Forte de comando.',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'durin-membro-kael',
    familyName: 'LaminaSombria',
    characterName: 'KaelVex',
    bdoClass: 'Hashashin',
    rank: 'Membro',
    ap: 314,
    aap: 316,
    dp: 404,
    gs: 720,
    focus: 'PvP',
    bio: 'Especialista em emboscadas e destruição de torres de artilharia inimigas.',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'durin-membro-lyra',
    familyName: 'LuaPrateada',
    characterName: 'LyraSolis',
    bdoClass: 'Wu-Sa',
    rank: 'Membro',
    ap: 309,
    aap: 309,
    dp: 398,
    gs: 707,
    focus: 'PvE',
    bio: 'Focada em grupos de Atoraxxion, santuários e auxílio a novos integrantes nas rotações.',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'durin-membro-bren',
    familyName: 'MaresDeObsidiana',
    characterName: 'BrenAlder',
    bdoClass: 'Corsária',
    rank: 'Membro',
    ap: 298,
    aap: 301,
    dp: 392,
    gs: 693,
    focus: 'Lifeskill',
    bio: 'Capitão de caravela e mestre em alquimia imperial. Abastece a guilda com elixires e banquetes.',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'durin-membro-mira',
    familyName: 'SussurroDeFogo',
    characterName: 'MiraKahn',
    bdoClass: 'Me-Gu',
    rank: 'Membro',
    ap: 312,
    aap: 314,
    dp: 402,
    gs: 716,
    focus: 'Híbrido',
    bio: 'Dano em área na linha central durante cercos e caçadora de tesouros em Valência.',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'durin-recruta-oren',
    familyName: 'AcoAntigo',
    characterName: 'OrenRath',
    bdoClass: 'Do-Sa',
    rank: 'Recruta',
    ap: 289,
    aap: 293,
    dp: 374,
    gs: 667,
    focus: 'PvE',
    bio: 'Recém-chegado às fileiras de Durin, em evolução para as Guerras de Nó Tier 2.',
    isPublic: true,
    isLocalBaseline: true,
  },
];

export const BASELINE_EVENTS: Omit<GuildEventRecord, 'authorUid' | 'createdAt'>[] = [
  {
    id: 'evt-cerco-serendia',
    title: 'Cerco Noturno nas Terras Altas de Serendia',
    category: 'Node War',
    eventDate: '14 de Dezembro de 2026',
    location: 'Planície de Serendia · Servidor Balenos 1',
    summary: 'Após duas horas de investidas sob fogo de catapultas e avanço coordenado pelos flancos, a bandeira rubra do dragão ergueu-se intacta sobre o forte rival. Quarenta e oito guerreiros mantiveram a linha sem recuar.',
    participantsCount: 48,
    imageKey: 'node_war',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'evt-garmoth-carmesim',
    title: 'Caçada ao Dragão Carmesim Garmoth',
    category: 'Chefe Mundial',
    eventDate: '08 de Dezembro de 2026',
    location: 'Ninho de Garmoth · Drieghan',
    summary: 'Reunimos cinco esquadrões completos para derrubar a fera sobre o desfiladeiro vulcânico. A sincronia entre tanques e curandeiros garantiu o abate sem perdas críticas e dois corações premiados à irmandade.',
    participantsCount: 54,
    imageKey: 'garmoth',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'evt-frota-vell',
    title: 'Travessia da Frota Durin contra Vell',
    category: 'Expedição Marítima',
    eventDate: '01 de Dezembro de 2026',
    location: 'Mar de Margoria · Território de Vell',
    summary: 'Oito galeões e caravelas zarparam do Porto Epheria ao entardecer. Sob raios e ondas negras, os canhões da frota mantiveram disparos constantes até a queda da criatura ancestral.',
    participantsCount: 36,
    imageKey: 'vell',
    isPublic: true,
    isLocalBaseline: true,
  },
  {
    id: 'evt-conselho-salao',
    title: 'Conselho da Guerra e Banquete em Heidel',
    category: 'Encontro',
    eventDate: '22 de Novembro de 2026',
    location: 'Salão da Fortaleza · Heidel',
    summary: 'Noite de alinhamento estratégico para a próxima temporada de Guerras de Nós, celebração das promoções de novos oficiais e distribuição dos espólios e contratos da guilda.',
    participantsCount: 62,
    imageKey: 'banquet',
    isPublic: true,
    isLocalBaseline: true,
  },
];

export interface RuleChapter {
  number: string;
  title: string;
  summary: string;
  clauses: string[];
}

export const GUILD_RULES: RuleChapter[] = [
  {
    number: '01',
    title: 'Respeito, Honra e Irmandade',
    summary: 'A força da Durin nasce da confiança mútua entre cada família que carrega nosso brasão.',
    clauses: [
      'Trate aliados e adversários com postura digna: ofensas pessoais, discriminação ou perseguição não são toleradas em nenhuma plataforma.',
      'Conflitos internos devem ser levados diretamente aos Oficiais ou ao Líder em privado, evitando desgaste público na Taverna ou no Discord.',
      'Recrutas em período de adaptação recebem apoio prioritário para evolução de equipamento, rotações PvE e integração às formações.',
    ],
  },
  {
    number: '02',
    title: 'Guerras de Nós e Presença Tática',
    summary: 'Organização e pontualidade definem nossas vitórias no campo de batalha.',
    clauses: [
      'As convocações oficiais ocorrem às terças e sextas-feiras, com concentração 20 minutos antes do início do cerco.',
      'Durante a guerra, a escuta no canal de voz é obrigatória para acompanhar ordens de rotação, defesa de forte e avanço coletivo.',
      'Ausências justificadas com antecedência junto aos oficiais preservam integralmente sua patente e elegibilidade aos benefícios semanais.',
    ],
  },
  {
    number: '03',
    title: 'Conduta em Mundo Aberto e Karma',
    summary: 'Defendemos nosso espaço com firmeza, sem provocar guerras desnecessárias.',
    clauses: [
      'Evite roubar rotações ocupadas ou provocar abates gratuitos contra guildas neutras sem autorização do conselho.',
      'Caso seja atacado em spot, registre o nome de família e a guilda adversária antes de solicitar reforço no canal Node War.',
      'Contas com karma negativo devem respeitar o limite de segurança nas cidades para não comprometer eventos coletivos.',
    ],
  },
  {
    number: '04',
    title: 'Chefes de Guilda, Expedições e Saques',
    summary: 'Participação ativa mantém o tesouro sólido e os pagamentos equilibrados.',
    clauses: [
      'Expedições semanais a Khan, Vell e Garmoth são anunciadas na agenda e abertas a todas as patentes.',
      'Elixires de grupo e suprimentos de cerco distribuídos pelo cofre são destinados exclusivamente às operações oficiais da Durin.',
      'A progressão do valor de contrato diário considera atividade semanal, presença em missões e contribuição nos eventos.',
    ],
  },
  {
    number: '05',
    title: 'Comunicação na Taverna e Discord',
    summary: 'Mantenha os canais organizados para que informações importantes cheguem rápido a todos.',
    clauses: [
      'Use o canal Geral para conversas livres, dúvidas e encontros; reserve Node War para chamadas de combate e alertas.',
      'Divulgações de trocas, caravelas e serviços de alquimia pertencem ao canal Comércio.',
      'É estritamente proibido compartilhar links suspeitos, programas externos não autorizados ou dados pessoais de outros jogadores.',
    ],
  },
  {
    number: '06',
    title: 'Disciplina, Inatividade e Conselho',
    summary: 'Critérios transparentes garantem justiça e continuidade para toda a irmandade.',
    clauses: [
      'Períodos superiores a 14 dias sem aviso prévio podem resultar em afastamento temporário para liberação de vaga ativa.',
      'Infrações graves ao código passam por deliberação do Conselho (Líder e Oficiais), com direito de esclarecimento antes de qualquer decisão.',
      'Membros afastados em boas condições podem solicitar retorno diretamente pelo portal de recrutamento.',
    ],
  },
];

export const GS_FORMULA = (ap: number, aap: number, dp: number): number =>
  Math.max(ap, aap) + dp;

export const VALIDATION_LIMITS = {
  chatTextMin: 1,
  chatTextMax: 500,
  familyMin: 2,
  familyMax: 40,
  charMin: 2,
  charMax: 40,
  discordMin: 2,
  discordMax: 40,
  availabilityMin: 2,
  availabilityMax: 80,
  motivationMin: 10,
  motivationMax: 800,
  bioMax: 240,
  officerNoteMax: 400,
  eventTitleMin: 3,
  eventTitleMax: 80,
  eventSummaryMin: 10,
  eventSummaryMax: 500,
  eventLocationMin: 2,
  eventLocationMax: 60,
  eventDateMin: 4,
  eventDateMax: 40,
  forumTitleMin: 3,
  forumTitleMax: 100,
  forumContentMin: 10,
  forumContentMax: 2000,
  forumScheduleMax: 80,
  forumReplyMin: 1,
  forumReplyMax: 1200,
  streamerNameMin: 2,
  streamerNameMax: 60,
  streamerUrlMin: 8,
  streamerUrlMax: 300,
  streamerDescMax: 400,
  streamerScheduleMax: 80,
} as const;

export function formatShortDate(date?: Date | null): string {
  if (!date) return 'agora';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export const MEMBER_RANKS: MemberRank[] = [
  'Mestre',
  'Assistente',
  'Conselheiro',
  'Oficial',
  'Membro',
  'Recruta',
];

export function normalizeRank(raw: unknown): MemberRank {
  const val = String(raw ?? '').trim();
  if (val === 'Líder' || val === 'Mestre') return 'Mestre';
  if (val === 'Assistente') return 'Assistente';
  if (val === 'Conselheiro') return 'Conselheiro';
  if (val === 'Oficial') return 'Oficial';
  if (val === 'Recruta') return 'Recruta';
  return 'Membro';
}

export const RANK_ORDER: Record<MemberRank, number> = {
  Mestre: 0,
  Assistente: 1,
  Conselheiro: 2,
  Oficial: 3,
  Membro: 4,
  Recruta: 5,
};

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  pendente: 'Pendente',
  entrevista: 'Em entrevista',
  aprovado: 'Aprovado',
  recusado: 'Recusado',
};

export interface HomeStatItem {
  label: string;
  value: string;
  detail: string;
}

export interface HomePillarItem {
  number: string;
  title: string;
  description: string;
  meta: string;
  cta: string;
  page: GuildPage;
}

export type AccentTheme = 'ouro' | 'carmesim' | 'prata';

export interface SiteGeneralSettings {
  guildName: string;
  brandShort: string;
  serverLabel: string;
  discordUrl: string;
  nodeWarSchedule: string;
  recruitmentOpen: boolean;
  recruitmentBanner: string;
  footerCopyright: string;
  siteTitle: string;
  crestUrl: string;
  heroImageUrl: string;
  tavernaBgUrl: string;
  accentTheme: AccentTheme;
  defaultAudioVolume: number;
}

export interface SiteHomeContent {
  heroEyebrow: string;
  heroTitle: string;
  heroHighlight: string;
  heroSubtitle: string;
  heroPrimaryCta: string;
  heroSecondaryCta: string;
  pillarsEyebrow: string;
  pillarsHeading: string;
  chroniclesEyebrow: string;
  chroniclesHeading: string;
  chroniclesCta: string;
  ctaEyebrow: string;
  ctaTitle: string;
  ctaDescription: string;
  ctaButtonLabel: string;
  stats: HomeStatItem[];
  pillars: HomePillarItem[];
}

export interface SitePagesContent {
  membersEyebrow: string;
  membersTitle: string;
  membersSubtitle: string;
  eventsEyebrow: string;
  eventsTitle: string;
  eventsSubtitle: string;
  rulesEyebrow: string;
  rulesTitle: string;
  rulesSubtitle: string;
  rulesAckTitle: string;
  rulesAckSubtitle: string;
  tavernaEyebrow: string;
  tavernaTitle: string;
  tavernaSubtitle: string;
  tavernaNote: string;
  recruitmentEyebrow: string;
  recruitmentTitle: string;
  recruitmentSubmitLabel: string;
}

export interface RuleChapterRecord extends RuleChapter {
  id: string;
  order: number;
  isLocalBaseline?: boolean;
}

export const IMAGE_PRESETS = [
  { label: 'Fortaleza Durin', url: GUILD_ASSETS.heroFortress },
  { label: 'Guerra de Nós', url: GUILD_ASSETS.eventNodeWar },
  { label: 'Dragão Garmoth', url: GUILD_ASSETS.eventGarmoth },
  { label: 'Frota Oceânica Vell', url: GUILD_ASSETS.eventVell },
  { label: 'Salão de Heidel', url: GUILD_ASSETS.eventBanquet },
  { label: 'Brasão Oficial', url: GUILD_ASSETS.crest },
] as const;

export const ACCENT_THEME_META: Record<
  AccentTheme,
  { label: string; gold: string; bright: string; dim: string; preview: string }
> = {
  ouro: {
    label: 'Ouro Antigo',
    gold: '#c9a14a',
    bright: '#e6c678',
    dim: '#8a6d30',
    preview: '#c9a14a',
  },
  carmesim: {
    label: 'Carmesim Durin',
    gold: '#b83232',
    bright: '#e05858',
    dim: '#7a1f1f',
    preview: '#b83232',
  },
  prata: {
    label: 'Prata Lunar',
    gold: '#a6b1c2',
    bright: '#d4dce8',
    dim: '#6d7787',
    preview: '#a6b1c2',
  },
};

export function resolveEventImage(
  evt: Pick<GuildEventRecord, 'imageKey' | 'imageUrl'>,
  mediaMap?: Record<string, string>
): string {
  const custom = evt.imageUrl?.trim();
  if (custom) {
    if (custom.startsWith('media://')) {
      const id = custom.slice('media://'.length).trim();
      if (mediaMap && mediaMap[id]) {
        return mediaMap[id];
      }
      return EVENT_IMAGE_MAP[evt.imageKey] ?? GUILD_ASSETS.eventNodeWar;
    }
    if (custom.startsWith('https://') || custom.startsWith('http://') || custom.startsWith('/')) {
      return custom;
    }
  }
  return EVENT_IMAGE_MAP[evt.imageKey] ?? GUILD_ASSETS.eventNodeWar;
}

export function resolveSafeUrl(
  url: string | undefined,
  fallback: string,
  mediaMap?: Record<string, string>
): string {
  const clean = url?.trim();
  if (!clean) return fallback;
  if (clean.startsWith('media://')) {
    const id = clean.slice('media://'.length).trim();
    if (mediaMap && mediaMap[id]) {
      return mediaMap[id];
    }
    return fallback;
  }
  if (clean.startsWith('https://') || clean.startsWith('http://') || clean.startsWith('/')) {
    return clean;
  }
  return fallback;
}

export const DEFAULT_GENERAL_SETTINGS: SiteGeneralSettings = {
  guildName: 'Guilda Durin',
  brandShort: 'Durin',
  serverLabel: 'Black Desert Online · Servidor América do Sul',
  discordUrl: '',
  nodeWarSchedule: 'Terças e Sextas às 21h',
  recruitmentOpen: true,
  recruitmentBanner: 'Aceitamos jogadores focados em Guerra de Nós, conteúdo PvE avançado ou navegação oceânica.',
  footerCopyright: '© 2026 Guilda Durin BDO. Portal comunitário independente sem vínculo oficial com a Pearl Abyss.',
  siteTitle: 'Guilda Durin BDO — Fortaleza, Honra e Conquista',
  crestUrl: GUILD_ASSETS.crest,
  heroImageUrl: GUILD_ASSETS.heroFortress,
  tavernaBgUrl: GUILD_ASSETS.eventBanquet,
  accentTheme: 'ouro',
  defaultAudioVolume: 35,
};

export const DEFAULT_HOME_CONTENT: SiteHomeContent = {
  heroEyebrow: 'Black Desert Online · Servidor SA',
  heroTitle: 'Forjados na Guerra.',
  heroHighlight: 'Unidos sob o Dragão.',
  heroSubtitle:
    'A Guilda Durin reúne guerreiros, navegadores e estrategistas em busca de batalhas memoráveis em Guerra de Nós, expedições a chefes mundiais e uma comunidade leal sem toxicidade.',
  heroPrimaryCta: 'Enviar candidatura',
  heroSecondaryCta: 'Ler código de conduta',
  pillarsEyebrow: 'A Fortaleza Durin',
  pillarsHeading: 'Disciplina de cerco com espírito de irmandade',
  chroniclesEyebrow: 'Crônicas Recentes',
  chroniclesHeading: 'Galeria de campanhas e vitórias',
  chroniclesCta: 'Ver galeria completa',
  ctaEyebrow: 'Alistamento Aberto',
  ctaTitle: 'Pronto para marchar com a Guilda Durin?',
  ctaDescription:
    'Aceitamos jogadores focados em Guerra de Nós, conteúdo PvE avançado ou navegação oceânica. Envie sua ficha de família para análise do conselho.',
  ctaButtonLabel: 'Ir para o recrutamento',
  stats: [
    { label: 'Famílias ativas', value: '68', detail: 'Servidor SA · Balenos' },
    { label: 'Média de equipamento', value: '718 GS', detail: 'PA / AAP + PD' },
    { label: 'Nós conquistados', value: '14', detail: 'Temporada atual' },
    { label: 'Expedições semanais', value: '6', detail: 'Garmoth · Vell · Khan' },
  ],
  pillars: [
    {
      number: '01',
      title: 'Guerra de Nós e Cerco',
      description:
        'Formações disciplinadas às terças e sextas-feiras com shotcall claro, defesa estruturada de forte e avanço coordenado pelos flancos.',
      meta: 'Tier 2 e Tier 3 · Terças e Sextas às 21h',
      page: 'eventos',
      cta: 'Ver crônicas de guerra',
    },
    {
      number: '02',
      title: 'Painel e Progressão',
      description:
        'Acompanhamento transparente de equipamento, classes e metas de cada família para equilibrar esquadrões PvP, grupos PvE e rotas marítimas.',
      meta: 'PA · AAP · PD · Foco de jogo',
      page: 'membros',
      cta: 'Explorar elenco',
    },
    {
      number: '03',
      title: 'Taverna em Tempo Real',
      description:
        'Salão dedicado para combinar chefes, trocas comerciais e reforços em mundo aberto com histórico persistente e emoticons da irmandade.',
      meta: 'Canais Geral · Node War · Comércio',
      page: 'taverna',
      cta: 'Entrar na Taverna',
    },
  ],
};

export const DEFAULT_PAGES_CONTENT: SitePagesContent = {
  membersEyebrow: 'Painel Interativo',
  membersTitle: 'Membros da Guilda',
  membersSubtitle:
    'Consulte patentes, classes e poder de combate das famílias que defendem o estandarte da Durin.',
  eventsEyebrow: 'Arquivo Visual',
  eventsTitle: 'Galeria de Eventos',
  eventsSubtitle:
    'Registros de cercos noturnos, abates de chefes mundiais, expedições marítimas e encontros do conselho em Black Desert Online.',
  rulesEyebrow: 'Carta da Fortaleza',
  rulesTitle: 'Código de Conduta',
  rulesSubtitle:
    'As diretrizes abaixo preservam o respeito entre as famílias, a disciplina nas Guerras de Nós e a longevidade da Guilda Durin em Black Desert Online.',
  rulesAckTitle: 'Confirme a leitura antes do alistamento',
  rulesAckSubtitle: 'O cumprimento destas normas mantém a reputação da Durin em todo o servidor.',
  tavernaEyebrow: 'Comunicação em Tempo Real',
  tavernaTitle: 'Taverna Durin',
  tavernaSubtitle:
    'Converse com a irmandade enquanto explora o mundo de Black Desert Online.',
  tavernaNote:
    'Mensagens são sincronizadas instantaneamente e salvas no histórico da guilda. Mantenha o respeito entre as famílias.',
  recruitmentEyebrow: 'Alistamento Oficial',
  recruitmentTitle: 'Recrutamento',
  recruitmentSubmitLabel: 'Enviar candidatura',
};


