/**
 * Lightweight cross-desktop localization (`en` + `pt-BR`) shared across GNOME, KDE, and X11.
 * Automatically detects the active system locale from `LC_ALL` / `LC_MESSAGES` / `LANG` / `Intl`.
 */

export type SupportedLocale = "en" | "pt-BR";

const PT_BR_STRINGS: Readonly<Record<string, string>> = {
  // Categories & Tabs
  "General": "Geral",
  "Shortcuts": "Atalhos",
  "Grid & Spacing": "Grade e Espaçamento",
  "Workspaces": "Espaços de Trabalho",
  "App Rules": "Regras de Apps",
  "Excluded Apps": "Apps Excluídos",
  "About": "Sobre",

  // Shortcut Categories
  "Move Window": "Mover Janela",
  "Focus Window": "Focar Janela",
  "Expand Span": "Expandir Área",
  "Shrink Span": "Reduzir Área",
  "Quick Snap": "Encaixe Rápido",
  "Workspace & Editor": "Espaço de Trabalho e Editor",

  // Shortcut Action Titles
  "Move Window Left": "Mover Janela para a Esquerda",
  "Move Window Right": "Mover Janela para a Direita",
  "Move Window Up": "Mover Janela para Cima",
  "Move Window Down": "Mover Janela para Baixo",
  "Move Window to Next Display": "Mover Janela para o Próximo Monitor",
  "Move Window to Previous Display": "Mover Janela para o Monitor Anterior",
  "Move Window to Next Desktop": "Mover Janela para a Próxima Área de Trabalho",
  "Move Window to Previous Desktop": "Mover Janela para a Área de Trabalho Anterior",
  "Focus Window Left": "Focar Janela à Esquerda",
  "Focus Window Right": "Focar Janela à Direita",
  "Focus Window Up": "Focar Janela Acima",
  "Focus Window Down": "Focar Janela Abaixo",
  "Focus Left": "Focar à Esquerda",
  "Focus Right": "Focar à Direita",
  "Focus Up": "Focar Acima",
  "Focus Down": "Focar Abaixo",
  "Swap Window Left": "Trocar Janela à Esquerda",
  "Swap Window Right": "Trocar Janela à Direita",
  "Swap Window Up": "Trocar Janela Acima",
  "Swap Window Down": "Trocar Janela Abaixo",
  "Expand Span Left": "Expandir Área à Esquerda",
  "Expand Span Right": "Expandir Área à Direita",
  "Expand Span Up": "Expandir Área Acima",
  "Expand Span Down": "Expandir Área Abaixo",
  "Shrink Span from Right": "Reduzir Área pela Direita",
  "Shrink Span from Left": "Reduzir Área pela Esquerda",
  "Shrink Span from Bottom": "Reduzir Área por Baixo",
  "Shrink Span from Top": "Reduzir Área por Cima",
  "Snap to Left Half": "Encaixar na Metade Esquerda",
  "Snap to Right Half": "Encaixar na Metade Direita",
  "Snap to Top Half": "Encaixar na Metade Superior",
  "Snap to Bottom Half": "Encaixar na Metade Inferior",
  "Snap to Top-Left Quarter": "Encaixar no Quarto Superior Esquerdo",
  "Snap to Top-Right Quarter": "Encaixar no Quarto Superior Direito",
  "Snap to Bottom-Left Quarter": "Encaixar no Quarto Inferior Esquerdo",
  "Snap to Bottom-Right Quarter": "Encaixar no Quarto Inferior Direito",
  "Center Window": "Centralizar Janela",
  "Quick Snap Overlay": "Sobreposição de Encaixe Rápido",
  "Tile All Open Windows": "Organizar Todas as Janelas Abertas",
  "Tile Windows with Dwindle": "Organizar Janelas com Dwindle",
  "Snap to Full Grid": "Encaixar na Grade Inteira",
  "Undo Last Snap": "Desfazer Último Encaixe",
  "Open Grid Layout Editor": "Abrir Editor de Grade",
  "Cycle Next Grid Layout": "Próximo Layout de Grade",
  "Cycle Previous Grid Layout": "Layout de Grade Anterior",
  "Toggle Lock Grid Layout": "Alternar Bloqueio da Grade",
  "Pause / Resume TesserGrid": "Pausar / Retomar TesserGrid",

  // Menu / Actions / Toasts
  "Pause TesserGrid": "Pausar TesserGrid",
  "Resume TesserGrid": "Retomar TesserGrid",
  "TesserGrid Paused": "TesserGrid Pausado",
  "TesserGrid Resumed": "TesserGrid Retomado",
  "Drag-to-snap, rules, and shortcuts suspended": "Arrastar para encaixar, regras e atalhos suspensos",
  "Window snapping and shortcuts active": "Encaixe de janelas e atalhos ativos",
  "Swap Window": "Trocar Janela",
  "Move to Desktop / Workspace": "Mover para Área / Espaço",
  "Halves & Quarters": "Metades e Quartos",
  "Left Half": "Metade Esquerda",
  "Right Half": "Metade Direita",
  "Top Half": "Metade Superior",
  "Bottom Half": "Metade Inferior",
  "Top-Left Quarter": "Quarto Superior Esquerdo",
  "Top-Right Quarter": "Quarto Superior Direito",
  "Bottom-Left Quarter": "Quarto Inferior Esquerdo",
  "Bottom-Right Quarter": "Quarto Inferior Direito",
  "Restored Window": "Janela Restaurada",
  "Centered Window": "Janela Centralizada",
  "Swapped Windows": "Janelas Trocadas",
  "No Adjacent Window": "Nenhuma Janela Adjacente",
  "Tiled {count} Windows": "{count} Janelas Organizadas",
  "Tiled 1 Window": "1 Janela Organizada",
  "Tiled {count} of {total} Windows": "{count} de {total} Janelas Organizadas",
  "Too Many Windows for Dwindle": "Janelas Demais para o Dwindle",
  "No Windows to Tile": "Nenhuma Janela para Organizar",
  "Unable to Focus Window": "Não foi possível focar a janela",
  "Automatically Tile Windows": "Organizar Janelas Automaticamente",
  "Keep the current arrangement until a window opens, closes, minimizes, or returns. Then use the current grid, leaving tiles occupied by app rules alone.": "Mantém a disposição atual até que uma janela seja aberta, fechada, minimizada ou restaurada. Depois, usa a grade atual e preserva os blocos ocupados por regras de apps.",
  "Grid Layout Locked": "Grade Bloqueada",
  "Grid Layout Unlocked": "Grade Desbloqueada",
  "Dividers protected from accidental resize": "Divisórias protegidas contra redimensionamento acidental",
  "Linked window resizing resumed": "Redimensionamento vinculado retomado",
  "Moved Window": "Janela Movida",
  "Sent to Workspace": "Enviado ao Espaço de Trabalho",
  "Already active": "Já ativo",
  "Already on this Desktop": "Já nesta Área de Trabalho",
  "Quick Snap — Press 1–9, 0, A–Z, Arrows (Shift to span), Enter, or Esc": "Encaixe Rápido — Pressione 1–9, 0, A–Z, Setas (Shift para expandir), Enter ou Esc",
  "Restore original window size on drag (unsnap)": "Restaurar tamanho original ao arrastar (desencaixar)",
  "Drag-to-edge snapping (top = grid, sides = halves)": "Encaixe nas bordas da tela (topo = grade, laterais = metades)",
  "Overlay activation delay": "Atraso de ativação da sobreposição",
  "Overlay opacity": "Opacidade da sobreposição",
  "Show snap flash & toast feedback": "Mostrar feedback visual e notificações",
  "Auto-realign snapped windows on display changes": "Realinhar janelas automaticamente ao mudar monitores",
  "Check for updates automatically (daily)": "Verificar atualizações automaticamente (diário)",
  "Follow window when moving to another Desktop": "Acompanhar janela ao mover para outra Área de Trabalho",
  "Re-snap window to destination Desktop's grid": "Reencaixar janela na grade da Área de Trabalho de destino",
  "Add App Rule": "Adicionar Regra de App",
  "No App Rules Yet": "Nenhuma Regra de App Ainda",
  "Move Window Shortcut": "Atalho Mover Janela",
  "Send App Shortcut": "Atalho Enviar App",
};

let currentLocale: SupportedLocale | null = null;

export function normalizeLocale(raw: string | null | undefined): SupportedLocale {
  if (!raw) return "en";
  const lower = raw.trim().toLowerCase();
  if (lower.startsWith("pt")) return "pt-BR";
  return "en";
}

export function detectSystemLocale(): SupportedLocale {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    const envLang = proc?.env?.LC_ALL ?? proc?.env?.LC_MESSAGES ?? proc?.env?.LANG;
    if (envLang && envLang.trim().length > 0 && envLang !== "C" && envLang !== "POSIX") {
      return normalizeLocale(envLang);
    }
  } catch {
    // Ignore restricted runtimes (e.g. GJS/QML)
  }
  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (intlLocale) return normalizeLocale(intlLocale);
  } catch {
    // Fallback to English
  }
  return "en";
}

export function getLocale(): SupportedLocale {
  if (currentLocale === null) {
    currentLocale = detectSystemLocale();
  }
  return currentLocale;
}

export function setLocale(locale: SupportedLocale | string | null): SupportedLocale {
  currentLocale = locale ? normalizeLocale(locale) : detectSystemLocale();
  return currentLocale;
}

export function t(
  key: string,
  vars?: Readonly<Record<string, string | number>>,
  localeOverride?: SupportedLocale,
): string {
  const locale = localeOverride ?? getLocale();
  let template = locale === "pt-BR" ? (PT_BR_STRINGS[key] ?? key) : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}
