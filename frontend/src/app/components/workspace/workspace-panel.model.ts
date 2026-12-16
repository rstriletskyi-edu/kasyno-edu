export type PanelContentType =
  | 'empty'
  | 'game-blackjack'
  | 'game-roulette'
  | 'game-slots'
  | 'learning-quiz'
  | 'learning-browser'
  | 'rating-coins'
  | 'rating-questions';

export type SplitDirection = 'horizontal' | 'vertical';

export type AddPanelSide = 'left' | 'right' | 'top' | 'bottom';

export interface PanelLeafNode {
  kind: 'leaf';
  id: string;
  content: PanelContentType;
}

export interface PanelSplitNode {
  kind: 'split';
  id: string;
  direction: SplitDirection;
  children: PanelNode[];
  sizes: number[];
}

export type PanelNode = PanelLeafNode | PanelSplitNode;

export interface PanelOptionDefinition {
  type: Exclude<PanelContentType, 'empty'>;
  label: string;
}

export interface PanelCategoryDefinition {
  id: 'games' | 'learning' | 'rating';
  label: string;
  icon: string;
  options: readonly PanelOptionDefinition[];
}

export const PANEL_CATEGORIES: readonly PanelCategoryDefinition[] = [
  {
    id: 'games',
    label: 'Gry',
    icon: 'lucideGamepad2',
    options: [
      { type: 'game-blackjack', label: 'Blackjack' },
      { type: 'game-roulette', label: 'Ruletka' },
      { type: 'game-slots', label: 'Sloty' },
    ],
  },
  {
    id: 'learning',
    label: 'Nauka',
    icon: 'lucideBookOpen',
    options: [
      { type: 'learning-quiz', label: 'Rozpocznij naukę' },
      { type: 'learning-browser', label: 'Przeglądaj pytania' },
    ],
  },
  {
    id: 'rating',
    label: 'Rankingi',
    icon: 'lucideTrophy',
    options: [
      { type: 'rating-coins', label: 'Ranking żetonów' },
      { type: 'rating-questions', label: 'Ranking fiszek' },
    ],
  },
];

export interface PanelOptionMeta {
  label: string;
  categoryLabel: string;
  icon: string;
}

export function getPanelOptionMeta(type: PanelContentType): PanelOptionMeta | null {
  if (type === 'empty') {
    return null;
  }

  for (const category of PANEL_CATEGORIES) {
    const match = category.options.find((option) => option.type === type);
    if (match) {
      return {
        label: match.label,
        categoryLabel: category.label,
        icon: category.icon,
      };
    }
  }

  return null;
}

export function isValidPanelContentType(value: unknown): value is PanelContentType {
  return (
    value === 'empty' ||
    value === 'game-blackjack' ||
    value === 'game-roulette' ||
    value === 'game-slots' ||
    value === 'learning-quiz' ||
    value === 'learning-browser' ||
    value === 'rating-coins' ||
    value === 'rating-questions'
  );
}
