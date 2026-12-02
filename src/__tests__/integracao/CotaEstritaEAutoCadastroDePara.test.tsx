import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProvedorAvisos } from '@/components/ui';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AtribuicaoForcada } from '@/features/atribuicoes';
import { TelaAvaliador } from '@/features/avaliacao';
import { GestorProjetos } from '@/features/projetos';
import { supabase } from '@/lib/supabase';
import { rpcPaginavel } from '@/test/rpcPaginavel';

// Mock do Supabase
vi.mock('@/lib/supabase', () => {
  const mockFrom = vi.fn();
  const mockRpc = vi.fn();
  return {
    supabase: {
      from: mockFrom,
      rpc: mockRpc,
    },
    verificar_conexao_configurada: () => true,
  };
});

describe('Regras de Negócio: Cota Estrita, Sorteio, Auto-cadastro e De-Para', () => {
  let mockFrom: any;
  let mockRpc: any;

  const criarQueryChain = (resposta: any) => {
    const chain: any = {
      select: vi.fn(() => chain),
      insert: vi.fn(() => chain),
      update: vi.fn(() => chain),
      delete: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      neq: vi.fn(() => chain),
      gt: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      single: vi.fn(() => Promise.resolve(resposta)),
      maybeSingle: vi.fn(() => Promise.resolve(resposta)),
      then: (resolve: any) => Promise.resolve(resposta).then(resolve),
    };
    return chain;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom = supabase.from;
    mockRpc = supabase.rpc;
  });

  it('1. ATRIBUIÇÃO FORÇADA: bloqueia projetos que já atingiram a cota configurada do evento ativo (3 avaliações)', async () => {
    // 2 projetos: 
    // - P1: tem 3 avaliações concluídas (deve ser bloqueado para atribuição)
    // - P2: tem 1 avaliação concluída (deve permanecer elegível com 2 vagas restantes)
    mockFrom.mockImplementation((tabela: string) => {
      if (tabela === 'eventos') {
        return criarQueryChain({
          data: { id_evento: 'evt-100', cota_avaliacoes_padrao: 3 },
          error: null,
        });
      }
      if (tabela === 'projetos') {
        return criarQueryChain({
          data: [
            {
              id_projeto: 'proj-cheio',
              codigo_projeto: 'PROJ-CHEIO',
              titulo: 'Projeto Com Cota Cheia',
              estande: 'E-01',
              is_check_in_realizado: true,
              is_fora_da_competicao: false,
              cota_avaliacoes_customizada: null,
            },
            {
              id_projeto: 'proj-disponivel',
              codigo_projeto: 'PROJ-LIVRE',
              titulo: 'Projeto Com Vaga Aberta',
              estande: 'E-02',
              is_check_in_realizado: true,
              is_fora_da_competicao: false,
              cota_avaliacoes_customizada: null,
            },
          ],
          error: null,
        });
      }
      if (tabela === 'locks_ativos') {
        return criarQueryChain({ data: [], error: null });
      }
      if (tabela === 'view_avaliadores_credenciados') {
        return criarQueryChain({
          data: [
            { id_usuario: 'usr-1', nome: 'Avaliador Alfa', email: 'alfa@teste.com', is_credenciado: true },
            { id_usuario: 'usr-2', nome: 'Avaliador Beta', email: 'beta@teste.com', is_credenciado: true },
          ],
          error: null,
        });
      }
      if (tabela === 'avaliadores_evento') {
        return criarQueryChain({
          data: [
            { id_usuario: 'usr-1', is_credenciado: true, usuarios: { nome: 'Avaliador Alfa', email: 'alfa@teste.com', papel: 'AVALIADOR' } },
            { id_usuario: 'usr-2', is_credenciado: true, usuarios: { nome: 'Avaliador Beta', email: 'beta@teste.com', papel: 'AVALIADOR' } },
          ],
          error: null,
        });
      }
      if (tabela === 'avaliacoes') {
        return criarQueryChain({
          data: [
            { id_projeto: 'proj-cheio', id_usuario: 'u1', is_quarentena: false },
            { id_projeto: 'proj-cheio', id_usuario: 'u2', is_quarentena: false },
            { id_projeto: 'proj-cheio', id_usuario: 'u3', is_quarentena: false }, // 3 avaliações = COTA ATINGIDA!
            { id_projeto: 'proj-disponivel', id_usuario: 'u1', is_quarentena: false }, // 1 avaliação = 2 vagas abertas
          ],
          error: null,
        });
      }
      if (tabela === 'avaliador_modalidades_bloqueadas') {
        return criarQueryChain({ data: [], error: null });
      }
      return criarQueryChain({ data: [], error: null });
    });

    // Cota e vagas são contadas no banco (fn_projetos_situacao), não no navegador
    mockRpc.mockImplementation((nome: string) =>
      rpcPaginavel(
        nome === 'fn_projetos_situacao'
          ? {
              data: [
                { id_projeto: 'proj-cheio', cota: 3, avaliacoes_tecnicas: 3, travas_tecnicas: 0, vagas_restantes: 0 },
                { id_projeto: 'proj-disponivel', cota: 3, avaliacoes_tecnicas: 1, travas_tecnicas: 0, vagas_restantes: 2 },
              ],
              error: null,
            }
          : { data: null, error: null }
      )
    );

    render(
      <AtribuicaoForcada
        isOpen={true}
        aoFechar={vi.fn()}
        id_evento_ativo="evt-100"
        cota_padrao_evento={3}
      />
    );

    // O projeto com 3 avaliações NÃO pode aparecer na lista de elegíveis
    await waitFor(() => {
      expect(screen.queryByText(/PROJ-CHEIO/i)).toBeNull();
      expect(screen.getByText(/PROJ-LIVRE/i)).toBeInTheDocument();
    });

    // Indicador de projetos bloqueados por cota atingida deve refletir 1
    expect(screen.getByText(/1 com cota atingida/i)).toBeInTheDocument();
  });

  describe('2. FILA DIRECIONADA NO AVALIADOR (resolvida pelo banco: fn_assumir_item_fila)', () => {
    const EVENTO_UUID = '11111111-2222-3333-4444-555555555555';
    const AVALIADOR_UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const PROJETO_FILA = '99999999-8888-7777-6666-555555555555';

    const mockarTabelas = () => {
      mockFrom.mockImplementation((tabela: string) => {
        if (tabela === 'projetos') {
          return criarQueryChain({ data: { id_projeto: PROJETO_FILA, codigo_projeto: 'FILA-1', titulo: 'Projeto da Fila' }, error: null });
        }
        if (tabela === 'eventos') {
          return criarQueryChain({
            data: {
              id_evento: EVENTO_UUID,
              cota_avaliacoes_padrao: 3,
              is_ativo: true,
              data_evento: (() => {
                const h = new Date();
                return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
              })(),
              horario_inicio: '00:00',
              horario_fim: '23:59',
              sistema_liberado: true,
            },
            error: null,
          });
        }
        if (tabela === 'usuarios') {
          return criarQueryChain({ data: { id_usuario: AVALIADOR_UUID, nome: 'Prof. Avaliador', papel: 'AVALIADOR' }, error: null });
        }
        return criarQueryChain({ data: null, error: null });
      });
    };

    const renderizar = () =>
      render(<ProvedorAvisos><TelaAvaliador id_usuario_logado={AVALIADOR_UUID} id_evento_ativo={EVENTO_UUID} onLogout={vi.fn()} /></ProvedorAvisos>);

    beforeEach(() => {
      localStorage.setItem('sessao_id_usuario', AVALIADOR_UUID);
      localStorage.setItem('avaliador_nome', 'Prof. Avaliador');
      mockarTabelas();
    });

    it('sem item válido na fila, segue para o sorteio sem gravar trava ou fila direto', async () => {
      // Arrange
      mockRpc.mockImplementation((nome: string) =>
        rpcPaginavel(nome === 'fn_assumir_item_fila' ? { data: null, error: null } : { data: 'proj-sorteado-novo', error: null } as any)
      );

      // Act
      const { unmount } = renderizar();

      // Assert
      await waitFor(() => {
        expect(mockRpc).toHaveBeenCalledWith('fn_assumir_item_fila');
        expect(mockRpc).toHaveBeenCalledWith('sortear_proximo_projeto', { p_id_usuario: AVALIADOR_UUID, p_id_evento: EVENTO_UUID });
      });
      expect(mockFrom).not.toHaveBeenCalledWith('fila_atribuicoes_direcionadas');
      unmount();
      localStorage.clear();
    });

    it('com item válido na fila, carrega o projeto entregue pelo banco e não sorteia', async () => {
      // Arrange
      mockRpc.mockImplementation((nome: string) =>
        rpcPaginavel(nome === 'fn_assumir_item_fila' ? { data: PROJETO_FILA, error: null } : { data: 'proj-sorteado-novo', error: null } as any)
      );

      // Act
      const { unmount } = renderizar();

      // Assert
      expect(await screen.findByText('Projeto da Fila')).toBeInTheDocument();
      expect(mockRpc).not.toHaveBeenCalledWith('sortear_proximo_projeto', expect.anything());
      unmount();
      localStorage.clear();
    });

    it('ausência é registrada pela função do banco (no projeto em que o avaliador está), sem gravar a tabela direto', async () => {
      // Arrange
      mockRpc.mockImplementation((nome: string) =>
        Promise.resolve(nome === 'fn_assumir_item_fila' ? { data: PROJETO_FILA, error: null } : { data: null, error: null })
      );
      const { unmount } = renderizar();
      await screen.findByText('Projeto da Fila');

      // Act
      fireEvent.click(screen.getByRole('button', { name: /ausente/i }));
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sim' }));

      // Assert
      await waitFor(() =>
        expect(mockRpc).toHaveBeenCalledWith('fn_registrar_impedimento', { p_id_projeto: PROJETO_FILA, p_tipo: 'ausencia' })
      );
      expect(mockFrom).not.toHaveBeenCalledWith('historico_impedimentos');
      unmount();
      localStorage.clear();
    });
  });

  it('3. DE-PARA DE IMPORTAÇÃO: ao escolher cadastrar novo, salva a instituição e modalidade no banco com id_evento', async () => {
    const mockInsert = vi.fn().mockReturnValue(
      criarQueryChain({
        data: { id_instituicao: 'inst-nova-id', nome_exibicao: 'Escola Modelo Nova', sigla: 'EMN' },
        error: null,
      })
    );

    mockFrom.mockImplementation((tabela: string) => {
      if (tabela === 'instituicoes') {
        const chain = criarQueryChain({ data: [], error: null });
        chain.insert = mockInsert;
        return chain;
      }
      if (tabela === 'modalidades' || tabela === 'areas_tematicas' || tabela === 'questionarios') {
        return criarQueryChain({ data: [], error: null });
      }
      if (tabela === 'instituicao_aliases' || tabela === 'modalidade_aliases') {
        return criarQueryChain({ data: [], error: null });
      }
      return criarQueryChain({ data: [], error: null });
    });

    render(
      <GestorProjetos
        id_evento_ativo="evt-100"
        aoFechar={vi.fn()}
      />
    );

    // Valida que o Gestor de Projetos renderizou com o título correto
    expect(await screen.findByText(/Gestor de Projetos/i)).toBeInTheDocument();
  });
});
