import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TelaAvaliador } from '@/features/avaliacao';
import { ProvedorAvisos } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { esperarSemViolacoesDeAcessibilidade } from '@/test/axe';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: { signOut: vi.fn().mockResolvedValue({ error: null }) },
  },
  isSupabaseConfigured: () => true,
  verificar_conexao_configurada: () => true,
}));

/**
 * Marcar "Ausente" registra impedimento e passa para o próximo projeto sem volta.
 * Estes testes garantem que o avaliador confirma a decisão (Sim / Não) antes de gravar
 * no banco, com "Não" como caminho seguro padrão.
 */
describe('TelaAvaliador - confirmação antes de registrar ausência', () => {
  const EVENTO = 'e0000000-0000-0000-0000-000000000001';
  const AVALIADOR = 'u0000000-0000-0000-0000-000000000001';
  const PROJETO = 'p0000000-0000-0000-0000-000000000099';

  const criarQueryChain = (resultado: unknown) => {
    const chain: Record<string, unknown> = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue(resultado),
      single: vi.fn().mockResolvedValue(resultado),
      delete: vi.fn().mockReturnThis(),
      insert: vi.fn().mockResolvedValue({ error: null }),
      upsert: vi.fn().mockResolvedValue({ error: null }),
      update: vi.fn().mockReturnThis(),
      then: (resolve: (valor: unknown) => unknown) => Promise.resolve(resultado).then(resolve),
    };
    return chain;
  };

  const montarTelaComProjeto = () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    vi.mocked(supabase.from).mockImplementation(((tabela: string) => {
      if (tabela === 'eventos') {
        return criarQueryChain({
          data: {
            id_evento: EVENTO,
            nome_evento: 'FETEC MS 2026',
            data_evento: '2020-01-01',
            horario_inicio: '08:00',
            horario_fim: '18:00',
            sistema_liberado: true,
            is_ativo: true,
          },
          error: null,
        });
      }
      if (tabela === 'locks_ativos') return criarQueryChain({ data: { id_projeto: PROJETO }, error: null });
      if (tabela === 'projetos') {
        return criarQueryChain({
          data: {
            id_projeto: PROJETO,
            titulo: 'Projeto no Estande',
            estande: 'EST-12',
            id_questionario_fixado: 'quest-1',
          },
          error: null,
        });
      }
      return criarQueryChain({ data: [], error: null });
    }) as never);

    return render(
      <ProvedorAvisos>
        <TelaAvaliador id_usuario_logado={AVALIADOR} id_evento_ativo={EVENTO} />
      </ProvedorAvisos>,
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('sessao_id_usuario', AVALIADOR);
    localStorage.setItem('avaliador_nome', 'Prof. Avaliador IFMS');
    localStorage.setItem('avaliador_email', 'avaliador@ifms.edu.br');
  });

  it('deve abrir janela de confirmação com Sim e Não ao clicar em Ausente, sem registrar antes da resposta', async () => {
    // Arrange
    const user = userEvent.setup();
    montarTelaComProjeto();
    await screen.findByText('Projeto no Estande');

    // Act
    await user.click(screen.getByRole('button', { name: /ausente/i }));

    // Assert
    const dialogo = screen.getByRole('alertdialog', { name: 'Confirmar ausência no estande?' });
    expect(within(dialogo).getByRole('button', { name: 'Não' })).toHaveFocus();
    expect(within(dialogo).getByRole('button', { name: 'Sim' })).toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalledWith('fn_registrar_impedimento', expect.anything());
  });

  it('não deve classificar como ausente quando clicar em Não', async () => {
    // Arrange
    const user = userEvent.setup();
    montarTelaComProjeto();
    await screen.findByText('Projeto no Estande');
    await user.click(screen.getByRole('button', { name: /ausente/i }));

    // Act
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Não' }));

    // Assert
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(supabase.rpc).not.toHaveBeenCalledWith('fn_registrar_impedimento', expect.anything());
    expect(screen.getByText('Projeto no Estande')).toBeInTheDocument();
    expect(screen.getByText('Aguardando confirmação de presença no estande')).toBeInTheDocument();
  });

  it('deve registrar ausência no banco quando clicar em Sim', async () => {
    // Arrange
    const user = userEvent.setup();
    montarTelaComProjeto();
    await screen.findByText('Projeto no Estande');
    await user.click(screen.getByRole('button', { name: /ausente/i }));

    // Act
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sim' }));

    // Assert
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('fn_registrar_impedimento', {
        p_id_projeto: PROJETO,
        p_tipo: 'ausencia',
      }),
    );
  });

  it('não deve ter violação de acessibilidade ao abrir a confirmação de ausência', async () => {
    // Arrange
    const user = userEvent.setup();
    const { container } = montarTelaComProjeto();
    await screen.findByText('Projeto no Estande');

    // Act
    await user.click(screen.getByRole('button', { name: /ausente/i }));
    screen.getByRole('alertdialog');

    // Assert
    await esperarSemViolacoesDeAcessibilidade(container);
  });
});
