/**
 * The vocabulary a screen is written in. One import, so a screen file starts
 * with what it does rather than with fifteen lines of plumbing.
 */

export { Link, navigate, useParam, useRoute } from '../app/router'
export { Icon, type IconName } from './Icon'
export { H1, Question, Sub, Eyebrow, EmptyState, FieldMsg, Page } from './Text'
export { Cta, PillButton, LinkButton, type CtaKind } from './Cta'
export { DimsTruck, Opening, TruckBusy, TruckGlyph, TruckLoader } from './Truck'
export { driveOff, paceOf, type Pace } from './motion'
export {
  Avatar,
  Buckets,
  Progress,
  Reveal,
  Row,
  RowList,
  Tag,
  useOpenBucket,
  type BucketSpec,
  type Tone,
} from './Row'
export { Ident, Status, Where } from './Cues'
export { Trip, type TripEnd } from './Trip'
export { Pick, PickBar, PickList } from './Pick'
export { NextStep, OneThing } from './NextStep'
export { Rail, Stepper, type RailPaper, type RailRollback, type RailStop } from './Rail'
export { Tabs, useTab, type TabSpec } from './Tabs'
export { Clocks, clocksOf, daysBetween, promiseClock, type ClockValue } from './Clocks'
export {
  ClockMini,
  ClockTable,
  Journey,
  JourneyDots,
  PlaceTile,
  StagePill,
  StepCell,
  TonePill,
  TripBox,
  WhenLine,
  tonePill,
  type TripBoxEnd,
} from './Journey'
export { JobTiles, type JobTile } from './JobTiles'
export { Countdown } from './Countdown'
export { CopyMail } from './CopyMail'
export { Token, look, type Place } from './Token'
export {
  AttachButton,
  AttachCards,
  MissingPapers,
  PaperRow,
  Papers,
  type CardSpec,
  type Drawn,
  type Paper,
} from './Papers'
export { AskRow, BigInput, Check, Chips, Field, FieldNote, Input, Select, Toggle } from './Form'
export { useForm, required, type FormState, type Rule } from './useForm'
export { SheetProvider, useSheet, FORM, type ConfirmSpec, type SheetApi, type SheetCtl, type SheetSpec } from './Sheet'
export { ToastProvider, useToast, type ToastApi } from './Toast'
export { ViewerProvider, useViewer, type Viewable } from './Viewer'
export { Grid, MoreRows, PAGE_SIZE, updatedWords, useWindow, type GridColumn, type GridFilter } from './Grid'
export { PersonAvatar, PersonLine, PersonName, initials, type PersonLike } from './Person'
