import { describe, it, expect } from 'vitest'
import {
  createResolvedCatalog,
  detectCompconKind,
  extractSheetDependencies,
  hydrateEncounterData,
  hydrateNpcSheet,
  hydratePilotSheet,
  previewCombatDamage,
  rollDamageExpression,
  rollLancerD20,
  rollStressCheck,
  rollStructureCheck,
  unwrapCompconPayload,
} from './index.ts'

describe('@lancer-lite/engine', () => {
  it('extrai exatamente os IDs LCP de um piloto COMP/CON', () => {
    const rawPilot = {
      id: 'p1',
      callsign: 'CALLSIGN',
      level: 2,
      mechSkills: [2, 1, 0, 1],
      talents: [{ id: 't_nuclear_cavalier', rank: 2 }],
      core_bonuses: [{ id: 'cb_auto_stabilizing_hardpoints' }],
      mechs: [
        {
          id: 'm1',
          frame: 'mf_everest',
          loadouts: [
            {
              systems: [{ id: 'ms_personalizations' }],
              mounts: [
                {
                  mount_type: 'Heavy',
                  slots: [{ weapon: { id: 'mw_heavy_machine_gun', mod: { id: 'wm_nanocomposite_adaptation' } } }],
                },
              ],
            },
          ],
        },
      ],
    }

    const deps = extractSheetDependencies(rawPilot)
    expect(deps.kind).toBe('pilot')
    expect(deps.itemIds).toEqual(
      expect.arrayContaining([
        't_nuclear_cavalier',
        'cb_auto_stabilizing_hardpoints',
        'mf_everest',
        'ms_personalizations',
        'mw_heavy_machine_gun',
        'wm_nanocomposite_adaptation',
      ])
    )
  })

  it('hidrata piloto com cálculo de stats LANCER e traduções pt-BR', () => {
    const catalog = createResolvedCatalog(
      [
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'frames',
          itemId: 'mf_everest',
          name: 'Everest',
          data: {
            id: 'mf_everest',
            name: 'Everest',
            stats: { hp: 10, armor: 0, evasion: 8, edef: 8, heatcap: 6, speed: 4, save: 10, sensor_range: 10, structure: 4, stress: 4, repcap: 5, size: 1 },
          },
        },
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'frames',
          itemId: 'mf_standard_pattern_i_everest',
          name: 'Everest',
          data: {
            id: 'mf_standard_pattern_i_everest',
            name: 'Everest',
            core_system: {
              name: 'Hyperspec Fuel Injector',
              active_name: 'Power Up',
              active_effect: 'Gain +1 Accuracy on all attacks.<br>Boost 1/turn free.',
              activation: 'Protocol',
            },
            traits: [
              {
                name: 'Initiative',
                description: '1/scene take any quick action as a free action.',
                use: 'Encounter',
              },
            ],
          },
        },
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'weapons',
          itemId: 'mw_assault_rifle',
          name: 'Assault Rifle',
          data: {
            id: 'mw_assault_rifle',
            name: 'Assault Rifle',
            size: 'Main',
            type: 'Rifle',
            range: [{ type: 'Range', val: 10 }],
            damage: [{ type: 'Kinetic', val: '1d6' }],
            tags: [{ id: 'tg_reliable', val: 2 }],
          },
        },
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'tags',
          itemId: 'tg_reliable',
          name: 'Reliable {VAL}',
          data: { id: 'tg_reliable', name: 'Reliable {VAL}' },
        },
      ],
      {
        'mw_assault_rifle.name': 'Rifle de Assalto',
        'tg_reliable.name': 'Confiável {VAL}',
      },
      'pt'
    )

    const sheet = hydratePilotSheet(
      {
        id: 'p1',
        name: 'Tiago',
        callsign: 'VANGUARD',
        level: 2, // grit = 1
        mechSkills: [2, 2, 0, 1], // +4 HP, +2 EVA, +1 SPD, +1 HEAT, +1 REP
        mechs: [
          {
            id: 'm1',
            name: 'Ironclad',
            frame: 'mf_everest',
            loadouts: [
              {
                mounts: [{ mount_type: 'Main', slots: [{ weapon: { id: 'mw_assault_rifle' } }] }],
                systems: [],
              },
            ],
          },
        ],
      },
      catalog
    )

    expect(sheet.grit).toBe(1)
    expect(sheet.vitals.maxHp).toBe(15) // 10 + 4 + 1
    expect(sheet.vitals.heatcap).toBe(7) // 6 + 1
    expect(sheet.combatStats.evasion).toBe(10) // 8 + 2
    expect(sheet.combatStats.speed).toBe(5) // 4 + floor(2/2)
    expect(sheet.weapons[0].name).toBe('Rifle de Assalto')
    expect(sheet.weapons[0].tags[0].name).toBe('Confiável 2')
    expect(sheet.weapons[0].tags[0].description).toContain('2')
  })

  it('extrai ações Invade, Quick Tech e Full Tech de sistemas equipados no piloto', () => {
    const catalog = createResolvedCatalog([
      {
        packId: 'core',
        packVersion: '1.0',
        category: 'systems',
        itemId: 'ms_horos_1',
        name: 'H0R_OS Upgrade I',
        data: {
          id: 'ms_horos_1',
          name: 'H0R_OS Upgrade I',
          type: 'Tech',
          actions: [
            {
              id: 'act_puppet',
              name: 'Puppet Systems',
              activation: 'Invade',
              terse: 'Move alvo até sua velocidade.',
              detail: '<p>Move o alvo à força.</p>',
            },
            {
              id: 'act_banish',
              name: 'Eject Power Cores',
              activation: 'Quick Tech',
              detail: 'Invasão rápida alternativa.',
            },
          ],
        },
      },
    ])

    const sheet = hydratePilotSheet(
      {
        id: 'p_hacker',
        name: 'Nyx',
        callsign: 'GOBLIN',
        level: 0,
        mechSkills: [0, 0, 2, 0],
        mechs: [
          {
            id: 'm_gob',
            name: 'Bit',
            frame: 'mf_goblin',
            loadouts: [{ mounts: [], systems: [{ id: 'ms_horos_1' }] }],
          },
        ],
      },
      catalog
    )

    expect(sheet.systems[0].actions).toEqual([
      {
        id: 'act_puppet',
        name: 'Puppet Systems',
        activation: 'Invade',
        terse: 'Move alvo até sua velocidade.',
        detail: 'Move o alvo à força.',
      },
      {
        id: 'act_banish',
        name: 'Eject Power Cores',
        activation: 'Quick Tech',
        terse: '',
        detail: 'Invasão rápida alternativa.',
      },
    ])
  })

  it('aplica regras de dano LANCER: Armadura, AP, Resistência, Overshield, Burn e cascata de Estrutura', () => {
    const base = {
      hp: 10,
      maxHp: 10,
      armor: 2,
      overshield: 3,
      burn: 0,
      heat: 2,
      heatcap: 6,
      structure: 4,
      maxStructure: 4,
      stress: 4,
      maxStress: 4,
      repairs: 4,
      maxRepairs: 4,
    }

    // Dano cinético 8: armadura absorve 2 → 6 → overshield absorve 3 → 3 de dano no PV (10 -> 7)
    const kinetic = previewCombatDamage(base, { amount: 8, type: 'Kinetic' })
    expect(kinetic.armorAbsorbed).toBe(2)
    expect(kinetic.overshieldAbsorbed).toBe(3)
    expect(kinetic.hpDamage).toBe(3)
    expect(kinetic.next.hp).toBe(7)
    expect(kinetic.next.overshield).toBe(0)

    // Dano AP + Resistente 7: ignora armadura, metade arredondada p/ cima = 4 → overshield 3 → 1 no PV
    const apRes = previewCombatDamage(base, { amount: 7, type: 'Energy', ap: true, resistant: true })
    expect(apRes.armorAbsorbed).toBe(0)
    expect(apRes.effectiveAmount).toBe(4)
    expect(apRes.next.hp).toBe(9)

    // Calor 6 sobre heat 2 (heatcap 6): estoura e consome 1 Estresse, sobra 2 de calor
    const heat = previewCombatDamage(base, { amount: 6, type: 'Heat' })
    expect(heat.stressLost).toBe(1)
    expect(heat.next.stress).toBe(3)
    expect(heat.next.heat).toBe(2)

    // Queimadura 4: ignora armadura, empilha burn=4
    const burn = previewCombatDamage(base, { amount: 4, type: 'Burn' })
    expect(burn.armorAbsorbed).toBe(0)
    expect(burn.burnAdded).toBe(4)
    expect(burn.next.burn).toBe(4)
  })

  it('rola d20 com Precisão/Dificuldade, dano crítico e tabelas de Estrutura/Estresse', () => {
    const seq = [0.95, 0.2, 0.8] // d20=20, d6=2, d6=5
    let i = 0
    const roll = rollLancerD20({ modifier: 2, accuracy: 2 }, () => seq[i++])
    expect(roll.rawD20).toBe(20)
    expect(roll.accDiffValue).toBe(5)
    expect(roll.total).toBe(27)
    expect(roll.isCrit).toBe(true)

    const dmgSeq = [0.1, 0.9, 0.5, 0.8] // 1, 6, 4, 5 → crit mantém 6 + 5 = 11 + 2 = 13
    let j = 0
    const dmg = rollDamageExpression('2d6+2', { crit: true }, () => dmgSeq[j++])
    expect(dmg.keptRolls).toEqual([6, 5])
    expect(dmg.total).toBe(13)

    // 1 duplo em Estrutura → Golpe Esmagador
    const struct = rollStructureCheck(2, 4, () => 0.0)
    expect(struct.resultKey).toBe('crushing_hit')

    // 5+ em Estresse → Desvio de Emergência
    const stress = rollStressCheck(3, 4, () => 0.9)
    expect(stress.resultKey).toBe('emergency_shunt')
  })

  it('hidrata encontro com NPCs e reforços (Tier + Elite)', () => {
    const catalog = createResolvedCatalog([
      {
        packId: 'lancer_core',
        packVersion: '1.0.0',
        category: 'npc_classes',
        itemId: 'npcc_assault',
        name: 'Assault',
        data: {
          id: 'npcc_assault',
          name: 'Assault',
          role: 'Striker',
          stats: { hp: [15, 18, 20], armor: [1, 1, 1], evade: [8, 10, 12], edef: [8, 9, 10], heatcap: [8, 8, 8], speed: [4, 4, 4], structure: [1, 1, 1], stress: [1, 1, 1], activations: [1, 1, 1] },
        },
      },
    ])

    const enc = hydrateEncounterData(
      {
        id: 'enc_1',
        name: 'Emboscada',
        npcs: [{ name: 'Assalto Alfa', class: 'npcc_assault', tier: 2, templates: ['npct_elite'], items: [] }],
        reinforcements: [{ name: 'Reforço 1', class: 'npcc_assault', tier: 1, items: [] }],
      },
      catalog
    )

    expect(enc.npcs).toHaveLength(1)
    expect(enc.npcs[0].vitals.maxHp).toBe(18)
    expect(enc.npcs[0].vitals.maxStructure).toBe(2)
    expect(enc.npcs[0].activations).toBe(2)
    expect(enc.reinforcements).toHaveLength(1)
  })

  it('importa e hidrata ficha de Piloto COMP/CON v3 com wrapper EXPORT_TYPE e dados embutidos', () => {
    const v3WrappedPilot = {
      EXPORT_TYPE: 'Save Pilot',
      data: {
        itemType: 'pilot',
        id: 'e97cf610-9315-43e3-88de-116e6a0e44d4',
        level: 1,
        callsign: 'NULL',
        name: "Tiago M'Lands",
        mechSkills: [2, 0, 0, 1],
        img: {
          portrait: '',
          cloud_portrait: 'https://d2c79xe1p61csc.cloudfront.net/pilots/ein_R%203-1.png',
        },
        talents: [
          {
            id: 't_duelist',
            rank: 1,
            data: {
              id: 't_duelist',
              name: 'Duelist',
              ranks: [{ name: 'Partisan', description: 'Gain +1 Accuracy on first Main Melee.' }],
            },
          },
        ],
        mechs: [
          {
            id: 'mech-1',
            name: 'Hail To The King',
            frame: 'mf_standard_pattern_i_everest',
            frameData: {
              id: 'mf_standard_pattern_i_everest',
              name: 'Everest',
              stats: {
                size: 1,
                structure: 4,
                stress: 4,
                armor: 0,
                hp: 10,
                evasion: 8,
                edef: 8,
                heatcap: 6,
                repcap: 5,
                sensor_range: 10,
                tech_attack: 0,
                save: 10,
                speed: 4,
              },
            },
            img: {
              portrait: '',
              cloud_portrait: 'https://ds69h3g1zxwgy.cloudfront.net/mech.png',
            },
            stats: {
              max: { hp: 0, structure: 0, stress: 0 },
              current: { hp: 0, structure: 0, stress: 0, heat: 0 },
            },
            loadouts: [
              {
                systems: [
                  {
                    id: 'ms_personalizations',
                    data: {
                      id: 'ms_personalizations',
                      name: 'Personalizations',
                      effect: 'You gain +2 HP.',
                      bonuses: [{ id: 'hp', val: 2 }],
                    },
                  },
                  {
                    id: 'ms_ferrous_lash',
                    data: {
                      id: 'ms_ferrous_lash',
                      name: 'Ferrous Lash',
                      actions: [{ activation: 'Quick', detail: 'Pull a character 5 spaces.' }],
                    },
                  },
                ],
                mounts: [
                  {
                    mount_type: 'Main',
                    slots: [
                      {
                        size: 'Main',
                        weapon: {
                          id: 'mw_charged_blade',
                          data: {
                            id: 'mw_charged_blade',
                            name: 'Charged Blade',
                            mount: 'Main',
                            type: 'Melee',
                            damage: [{ type: 'Energy', val: '1d3+3' }],
                            range: [{ type: 'Threat', val: 1 }],
                            tags: [{ id: 'tg_ap' }],
                          },
                        },
                      },
                    ],
                    extra: [],
                  },
                ],
              },
            ],
            active_loadout_index: 0,
          },
        ],
      },
    }

    expect(detectCompconKind(v3WrappedPilot)).toBe('pilot')
    expect(unwrapCompconPayload(v3WrappedPilot)?.callsign).toBe('NULL')

    const deps = extractSheetDependencies(v3WrappedPilot)
    expect(deps.kind).toBe('pilot')
    expect(deps.itemIds).toEqual(
      expect.arrayContaining([
        'mf_standard_pattern_i_everest',
        'ms_personalizations',
        'ms_ferrous_lash',
        'mw_charged_blade',
        't_duelist',
      ])
    )

    // Mesmo com catálogo vazio (ex.: offline / LCP customizado), usa dados embutidos v3
    const sheet = hydratePilotSheet(v3WrappedPilot, createResolvedCatalog([]))
    expect(sheet.callsign).toBe('NULL')
    expect(sheet.mechName).toBe('Hail To The King')
    expect(sheet.frameName).toBe('Everest')
    expect(sheet.portrait).toBe('https://d2c79xe1p61csc.cloudfront.net/pilots/ein_R%203-1.png')
    expect(sheet.mechPortrait).toBe('https://ds69h3g1zxwgy.cloudfront.net/mech.png')
    // 10 (frame) + 4 (hull 2*2) + 1 (grit LL1) + 2 (Personalizations) = 17
    expect(sheet.vitals.maxHp).toBe(17)
    expect(sheet.vitals.hp).toBe(17) // Não deve zerar por causa de stats.current.hp=0
    expect(sheet.vitals.heatcap).toBe(7)
    expect(sheet.weapons).toHaveLength(1)
    expect(sheet.weapons[0].name).toBe('Charged Blade')
    expect(sheet.weapons[0].damage[0]).toEqual({ type: 'Energy', val: '1d3+3' })
    expect(sheet.systems[1].effect).toContain('Pull a character 5 spaces.')
    expect(sheet.talents[0].ranks[0].name).toBe('Partisan')
  })

  it('detecta e hidrata NPC e Encontro no formato COMP/CON v3', () => {
    const v3Npc = {
      npcType: 'unit',
      id: 'npc-v3-1',
      name: 'Bombard V3',
      tier: 2,
      class: {
        id: 'npcc_bombard',
        data: {
          id: 'npcc_bombard',
          name: 'Bombard',
          role: 'artillery',
          stats: {
            hp: [12, 16, 20],
            armor: [1, 1, 1],
            evade: [7, 8, 9],
            edef: [8, 10, 12],
            heatcap: [8, 8, 8],
            speed: [3, 3, 3],
            structure: [1, 1, 1],
            stress: [1, 1, 1],
            activations: [1, 1, 1],
          },
        },
      },
      templates: [{ id: 'npct_elite', data: { id: 'npct_elite', name: 'Elite' } }],
      features: [
        {
          id: 'npcf_bombard_cannon',
          data: {
            id: 'npcf_bombard_cannon',
            name: 'Bombard Cannon',
            type: 'Weapon',
            attack_bonus: [2, 4, 6],
            damage: [{ type: 'Explosive', val: [5, 7, 8] }],
            range: [{ type: 'Range', val: 25 }],
          },
        },
      ],
    }

    expect(detectCompconKind(v3Npc)).toBe('npc')
    const npcDeps = extractSheetDependencies(v3Npc)
    expect(npcDeps.itemIds).toEqual(expect.arrayContaining(['npcc_bombard', 'npct_elite', 'npcf_bombard_cannon']))
    const npc = hydrateNpcSheet(v3Npc, createResolvedCatalog([]))
    expect(npc.classId).toBe('npcc_bombard')
    expect(npc.vitals.maxHp).toBe(16)
    expect(npc.vitals.maxStructure).toBe(2)
    expect(npc.features[0].damage?.[0].val).toBe(7)

    const v3Enc = {
      itemType: 'Encounter',
      id: 'enc-v3-1',
      name: 'Holdout V3',
      sitrep: { id: 'sitrep_holdout', name: 'Holdout' },
      environment: { name: 'Electrical Storms' },
      combatants: [
        { id: 'c1', side: 'enemy', reinforcement: false, actor: v3Npc },
        { id: 'c2', side: 'enemy', reinforcement: true, actor: { ...v3Npc, id: 'npc-v3-2', name: 'Reforço V3' } },
      ],
    }
    expect(detectCompconKind(v3Enc)).toBe('encounter')
    const enc = hydrateEncounterData(v3Enc, createResolvedCatalog([]))
    expect(enc.sitrepName).toBe('Holdout')
    expect(enc.environmentName).toBe('Electrical Storms')
    expect(enc.npcs).toHaveLength(1)
    expect(enc.reinforcements).toHaveLength(1)
  })

  it('resolve tradução PT-BR de description e actions em armas e sistemas', () => {
    const catalog = createResolvedCatalog(
      [
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'frames',
          itemId: 'mf_standard_pattern_i_everest',
          name: 'Everest',
          data: {
            id: 'mf_standard_pattern_i_everest',
            name: 'Everest',
            core_system: {
              name: 'Hyperspec Fuel Injector',
              active_name: 'Power Up',
              active_effect: 'Gain +1 Accuracy on all attacks.<br>Boost 1/turn free.',
              activation: 'Protocol',
            },
            traits: [
              {
                name: 'Initiative',
                description: '1/scene take any quick action as a free action.',
                use: 'Encounter',
              },
            ],
          },
        },
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'weapons',
          itemId: 'mw_charged_blade',
          name: 'Charged Blade',
          data: {
            id: 'mw_charged_blade',
            name: 'Charged Blade',
            mount: 'Main',
            type: 'Melee',
            description: 'Much like GMS mechs...',
          },
        },
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'systems',
          itemId: 'ms_active_camouflage',
          name: 'Active Camouflage',
          data: {
            id: 'ms_active_camouflage',
            name: 'Active Camouflage',
            type: 'System',
            actions: [{ name: 'Activate', activation: 'Quick', detail: 'Gain Invisible.' }],
          },
        },
      ],
      {
        'mf_standard_pattern_i_everest.core_system.name': 'Injetor de Combustível Hiperespec',
        'mf_standard_pattern_i_everest.core_system.active_name': 'Potencializar',
        'mf_standard_pattern_i_everest.core_system.active_effect':
          'Receba +1 Precisão em todos os ataques.<br/>Impulso 1/turno grátis.',
        'mf_standard_pattern_i_everest.trait_initiative.name': 'Iniciativa',
        'mf_standard_pattern_i_everest.trait_initiative.description':
          '1/cena, o Evereste pode realizar qualquer Ação Rápida como Ação Livre.',
        'mw_charged_blade.name': 'Lâmina Energizada',
        'mw_charged_blade.description': 'Assim como os mechas da SMG.<br/>Linha Tipo-II.',
        'ms_active_camouflage.name': 'Camuflagem Ativa',
        'ms_active_camouflage.action_0.detail': 'Você fica Invisível.',
      },
      'pt'
    )

    const pilot = hydratePilotSheet(
      {
        id: 'p_pt',
        name: 'Piloto',
        callsign: 'CALL',
        mechs: [
          {
            id: 'm1',
            name: 'EVEREST',
            frame: 'mf_standard_pattern_i_everest',
            loadouts: [
              {
                mounts: [{ mount_type: 'Main', slots: [{ weapon: { id: 'mw_charged_blade' } }] }],
                systems: [{ id: 'ms_active_camouflage' }],
              },
            ],
          },
        ],
      },
      catalog
    )

    expect(pilot.weapons[0].name).toBe('Lâmina Energizada')
    expect(pilot.weapons[0].effect).toBe('Assim como os mechas da SMG.\nLinha Tipo-II.')
    expect(pilot.systems[0].name).toBe('Camuflagem Ativa')
    expect(pilot.systems[0].effect).toContain('Você fica Invisível.')
    expect(pilot.coreSystem).toEqual({
      name: 'Injetor de Combustível Hiperespec',
      description: '',
      activeName: 'Potencializar',
      activeEffect: 'Receba +1 Precisão em todos os ataques.\nImpulso 1/turno grátis.',
      activation: 'Protocol',
    })
    expect(pilot.frameTraits).toEqual([
      {
        name: 'Iniciativa',
        description: '1/cena, o Evereste pode realizar qualquer Ação Rápida como Ação Livre.',
        use: 'Encounter',
      },
    ])
  })
})
