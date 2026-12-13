import React from 'react';
import { View } from 'react-native';
import { Scaffold, Text } from '@/components';
import { APP_VERSION } from '@/config/appInfo';
import type { RootScreenProps } from '@/navigation/types';

type Doc = { title: string; updated: string; sections: { h: string; p: string[] }[] };

const DOCS: Record<'privacy' | 'terms' | 'licenses', Doc> = {
  privacy: {
    title: 'Política de privacidade',
    updated: 'Dezembro de 2026',
    sections: [
      {
        h: 'O que o DataSense guarda',
        p: [
          'Os pacotes de dados que registas, o consumo de dados por app medido pelo Android neste telemóvel, os saldos que leres ou colares, e as tuas definições.',
          'O nome, o número de telefone e a operadora servem para criar a tua conta e personalizar a app.',
        ],
      },
      {
        h: 'Onde ficam os dados',
        p: [
          'Nesta versão, por omissão, tudo fica apenas neste telemóvel. Não existe cópia de segurança: se desinstalares a app, perderes ou trocares de telemóvel, os dados perdem-se. Podes exportar o histórico em Definições › Privacidade.',
          'Se a tua versão estiver ligada a um servidor, os dados são enviados para esse servidor e protegidos com a tua conta.',
        ],
      },
      {
        h: 'Mensagens SMS',
        p: ['Se deres permissão, a app lê apenas as mensagens das operadoras para detetar compras de pacotes e saldos. O conteúdo é analisado no telemóvel; as mensagens não são enviadas a ninguém.'],
      },
      {
        h: 'Estatísticas anónimas',
        p: ['Desligado por omissão. Se o ligares em Definições › Privacidade, são enviados apenas erros técnicos anónimos (área, mensagem curta, versão da app, plataforma e modelo). Nunca enviamos telefone, nome, SMS nem consumo.'],
      },
      {
        h: 'Os teus direitos',
        p: ['Podes apagar todos os teus dados a qualquer momento em Definições › Privacidade. Para qualquer pedido ou dúvida, usa Definições › Ajuda e feedback.'],
      },
    ],
  },
  terms: {
    title: 'Termos de serviço',
    updated: 'Dezembro de 2026',
    sections: [
      {
        h: 'O que é o DataSense',
        p: ['Uma ferramenta para acompanhares os teus pacotes de dados móveis e o consumo medido no telemóvel. Não é um serviço de nenhuma operadora e não está afiliado a Vodacom, Movitel ou Tmcel.'],
      },
      {
        h: 'Valores estimados',
        p: [
          'Os saldos e as perdas mostrados são estimativas feitas a partir do consumo medido pelo Android e dos preços do catálogo. A fonte oficial é sempre a tua operadora; os valores podem diferir.',
          'Os preços e as regras dos pacotes podem mudar e estar desatualizados. Podes avisar-nos em Ajuda e feedback.',
        ],
      },
      {
        h: 'Uso aceitável',
        p: ['Usa a app apenas para os teus próprios dados. Não tentes interferir com o funcionamento da app nem de servidores ligados a ela.'],
      },
      {
        h: 'Responsabilidade',
        p: ['A app é fornecida tal como está, nesta fase de testes, sem garantia de funcionamento contínuo. Não nos responsabilizamos por decisões de compra tomadas apenas com base nas estimativas.'],
      },
    ],
  },
  licenses: {
    title: 'Licenças de código aberto',
    updated: '',
    sections: [
      { h: 'React Native e Expo', p: ['Licença MIT. © Meta Platforms, Inc. e a comunidade Expo.'] },
      { h: 'React Navigation, Zustand, React', p: ['Licença MIT.'] },
      { h: 'Material Icons', p: ['Licença Apache 2.0. © Google.'] },
      { h: 'Simple Icons', p: ['Licença CC0 1.0 (domínio público).'] },
      { h: 'SQLite', p: ['Domínio público.'] },
    ],
  },
};

export function LegalScreen({ route }: RootScreenProps<'Legal'>) {
  const d = DOCS[route.params.doc];
  return (
    <Scaffold back title={d.title} largeTitle={null}>
      <View style={{ gap: 18, paddingTop: 8, paddingBottom: 24 }}>
        {d.updated ? <Text variant="bodySmall" color="onSurfaceVariant">Atualizado em {d.updated} · versão {APP_VERSION}</Text> : null}
        {d.sections.map((s) => (
          <View key={s.h} style={{ gap: 6 }}>
            <Text variant="titleMedium">{s.h}</Text>
            {s.p.map((t) => (
              <Text key={t} variant="bodyMedium" color="onSurfaceVariant">{t}</Text>
            ))}
          </View>
        ))}
      </View>
    </Scaffold>
  );
}
