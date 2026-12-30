// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

/**
 * FE unit stub for `lucide-vue-next`.
 * Icons are decorative in unit mounts; render a named empty SVG.
 */
import { defineComponent, h } from 'vue';

function icon(name) {
  return defineComponent({
    name,
    inheritAttrs: false,
    setup(_, { attrs }) {
      return () => h('svg', { 'data-lucide': name, ...attrs });
    },
  });
}

export const ArrowDown = icon('ArrowDown');
export const ArrowUp = icon('ArrowUp');
export const BarChart3 = icon('BarChart3');
export const Bell = icon('Bell');
export const Bold = icon('Bold');
export const Bookmark = icon('Bookmark');
export const Boxes = icon('Boxes');
export const Braces = icon('Braces');
export const Building2 = icon('Building2');
export const Calendar = icon('Calendar');
export const CalendarClock = icon('CalendarClock');
export const Check = icon('Check');
export const CheckCircle2 = icon('CheckCircle2');
export const ChevronDown = icon('ChevronDown');
export const ChevronLeft = icon('ChevronLeft');
export const ChevronRight = icon('ChevronRight');
export const ChevronsUpDown = icon('ChevronsUpDown');
export const ChevronUp = icon('ChevronUp');
export const CircleAlert = icon('CircleAlert');
export const CircleCheck = icon('CircleCheck');
export const CircleHelp = icon('CircleHelp');
export const CircleOff = icon('CircleOff');
export const Clock = icon('Clock');
export const CloudOff = icon('CloudOff');
export const Copy = icon('Copy');
export const Database = icon('Database');
export const Download = icon('Download');
export const EllipsisVertical = icon('EllipsisVertical');
export const Equal = icon('Equal');
export const Code = icon('Code');
export const File = icon('File');
export const FileArchive = icon('FileArchive');
export const FileAudio = icon('FileAudio');
export const FileCode = icon('FileCode');
export const FileImage = icon('FileImage');
export const FileSpreadsheet = icon('FileSpreadsheet');
export const FileText = icon('FileText');
export const FileVideo = icon('FileVideo');
export const FlaskConical = icon('FlaskConical');
export const Folder = icon('Folder');
export const Heading2 = icon('Heading2');
export const Heading3 = icon('Heading3');
export const FolderSync = icon('FolderSync');
export const Funnel = icon('Funnel');
export const GitBranch = icon('GitBranch');
export const GripVertical = icon('GripVertical');
export const Hash = icon('Hash');
export const History = icon('History');
export const Home = icon('Home');
export const House = icon('House');
export const Image = icon('Image');
export const Info = icon('Info');
export const Italic = icon('Italic');
export const Languages = icon('Languages');
export const Layers = icon('Layers');
export const LayoutGrid = icon('LayoutGrid');
export const LineChart = icon('LineChart');
export const Link2 = icon('Link2');
export const Link2Off = icon('Link2Off');
export const Library = icon('Library');
export const List = icon('List');
export const ListOrdered = icon('ListOrdered');
export const Loader2 = icon('Loader2');
export const LogOut = icon('LogOut');
export const Menu = icon('Menu');
export const MessageCircle = icon('MessageCircle');
export const MessageSquare = icon('MessageSquare');
export const Minus = icon('Minus');
export const Monitor = icon('Monitor');
export const Moon = icon('Moon');
export const MoreHorizontal = icon('MoreHorizontal');
export const MoreVertical = icon('MoreVertical');
export const OctagonX = icon('OctagonX');
export const PanelLeft = icon('PanelLeft');
export const Pencil = icon('Pencil');
export const PieChart = icon('PieChart');
export const Plus = icon('Plus');
export const Quote = icon('Quote');
export const Redo2 = icon('Redo2');
export const RefreshCw = icon('RefreshCw');
export const RotateCcw = icon('RotateCcw');
export const Save = icon('Save');
export const School = icon('School');
export const Search = icon('Search');
export const Settings = icon('Settings');
export const Shield = icon('Shield');
export const Sparkles = icon('Sparkles');
export const SlidersHorizontal = icon('SlidersHorizontal');
export const Star = icon('Star');
export const Strikethrough = icon('Strikethrough');
export const Sun = icon('Sun');
export const Trash2 = icon('Trash2');
export const TriangleAlert = icon('TriangleAlert');
export const Undo2 = icon('Undo2');
export const Upload = icon('Upload');
export const User = icon('User');
export const UserCog = icon('UserCog');
export const UserRound = icon('UserRound');
export const Users = icon('Users');
export const X = icon('X');
export const XCircle = icon('XCircle');
