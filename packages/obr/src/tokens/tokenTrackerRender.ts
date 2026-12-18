import { buildCurve, buildImage, buildShape, buildText, type Item } from '@owlbear-rodeo/sdk'
import {
  TOKEN_TRACKER_ITEM_METADATA_KEY,
  TOKEN_TRACKER_ITEM_SLOT_KEY,
} from './tokenTrackerTypes.ts'
import { roundedBarPoints, type DrawCommand } from './tokenTrackerLayout.ts'
import { getTrackerIconUrl } from './tokenTrackerIcons.ts'

const FONT = 'Roboto, sans-serif'
const PREFIX = 'cc_tt_'
const DISABLED_ATTACHMENT_BEHAVIORS = ['ROTATION', 'SCALE', 'VISIBLE', 'COPY'] as const

const TEXT_STROKE_COLOR = '#000000'
const TEXT_STROKE_OPACITY = 0.7
const TEXT_STROKE_WIDTH = 2
const ICON_VIEWBOX = 100
const DEFAULT_SCENE_DPI = 150

export function tokenTrackerItemId(tokenId: string, key: string): string {
  return `${PREFIX}${tokenId}_${key}`
}

export function isTokenTrackerItem(item: Item): boolean {
  if (item.metadata && item.metadata[TOKEN_TRACKER_ITEM_METADATA_KEY] === true) return true
  return item.id.startsWith(PREFIX)
}

export interface BuildTokenTrackerItemsOptions {
  visible: boolean
  sceneDpi?: number
}

export function buildTokenTrackerItems(
  tokenId: string,
  commands: DrawCommand[],
  options: BuildTokenTrackerItemsOptions
): Item[] {
  const items: Item[] = []

  for (const command of commands) {
    const id = tokenTrackerItemId(tokenId, command.key)
    const metadata = {
      [TOKEN_TRACKER_ITEM_METADATA_KEY]: true,
      [TOKEN_TRACKER_ITEM_SLOT_KEY]: command.slot,
    }

    if (command.kind === 'rect') {
      items.push(
        buildCurve()
          .fillColor(command.fill)
          .fillOpacity(command.opacity)
          .strokeWidth(0)
          .tension(0)
          .closed(true)
          .points(roundedBarPoints(command.width, command.height, command.radius, command.fillPortion))
          .position({ x: command.x, y: command.y })
          .attachedTo(tokenId)
          .layer('ATTACHMENT')
          .locked(true)
          .id(id)
          .metadata(metadata)
          .visible(options.visible)
          .disableAttachmentBehavior([...DISABLED_ATTACHMENT_BEHAVIORS])
          .disableHit(true)
          .build()
      )
      continue
    }

    if (command.kind === 'icon') {
      items.push(
        buildImage(
          {
            width: ICON_VIEWBOX,
            height: ICON_VIEWBOX,
            mime: 'image/svg+xml',
            url: getTrackerIconUrl(command.icon),
          },
          {
            offset: { x: ICON_VIEWBOX / 2, y: ICON_VIEWBOX / 2 },
            dpi: options.sceneDpi ?? DEFAULT_SCENE_DPI,
          }
        )
          .scale({ x: command.size / ICON_VIEWBOX, y: command.size / ICON_VIEWBOX })
          .position({ x: command.cx, y: command.cy })
          .attachedTo(tokenId)
          .layer('ATTACHMENT')
          .locked(true)
          .id(id)
          .metadata(metadata)
          .visible(options.visible)
          .disableAttachmentBehavior([...DISABLED_ATTACHMENT_BEHAVIORS])
          .disableHit(true)
          .build()
      )
      continue
    }

    if (command.kind === 'circle' || command.kind === 'square') {
      const size = command.kind === 'circle' ? command.diameter : command.size
      items.push(
        buildShape()
          .shapeType(command.kind === 'circle' ? 'CIRCLE' : 'RECTANGLE')
          .width(size)
          .height(size)
          .fillColor(command.fill)
          .fillOpacity(command.opacity)
          .strokeWidth(0)
          .position({ x: command.cx, y: command.cy })
          .attachedTo(tokenId)
          .layer('ATTACHMENT')
          .locked(true)
          .id(id)
          .metadata(metadata)
          .visible(options.visible)
          .disableAttachmentBehavior([...DISABLED_ATTACHMENT_BEHAVIORS])
          .disableHit(true)
          .build()
      )
      continue
    }

    items.push(
      buildText()
        .plainText(command.text)
        .textType('PLAIN')
        .fontFamily(FONT)
        .fontSize(command.fontSize)
        .fontWeight(400)
        .width(command.width)
        .height(command.height)
        .textAlign(command.align.toUpperCase() as 'LEFT' | 'CENTER' | 'RIGHT')
        .textAlignVertical(command.verticalAlign.toUpperCase() as 'TOP' | 'MIDDLE' | 'BOTTOM')
        .fillColor(command.color)
        .fillOpacity(1)
        .strokeColor(TEXT_STROKE_COLOR)
        .strokeOpacity(TEXT_STROKE_OPACITY)
        .strokeWidth(TEXT_STROKE_WIDTH)
        .position({ x: command.x, y: command.y })
        .attachedTo(tokenId)
        .layer('TEXT')
        .locked(true)
        .id(id)
        .metadata(metadata)
        .visible(options.visible)
        .disableAttachmentBehavior([...DISABLED_ATTACHMENT_BEHAVIORS])
        .disableHit(true)
        .build()
    )
  }

  return items
}

export function findStaleTokenTrackerItemIds(existingIds: string[], wantedIds: string[]): string[] {
  const wanted = new Set(wantedIds)
  return existingIds.filter((id) => !wanted.has(id))
}
