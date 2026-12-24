import { useState } from 'react';
import { ActivityIndicator, FlatList, View, type ViewProps } from 'react-native';
import { Icon } from '@/components/icon';
import { Avatar, Empty, Row, SearchField } from '@/components/ui';
import { useChats } from '@/lib/chat';
import { useLive } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { api } from '../../convex/_generated/api';

export function PeoplePicker({ selected, onToggle, exclude = [], header }: {
  selected: string[]; onToggle: (id: string) => void; exclude?: string[]; header?: ViewProps['children'];
}) {
  const c = useColors();
  const { online } = useChats();
  const people = useLive(api.users.list, {});
  const [search, setSearch] = useState('');

  if (!people) return <ActivityIndicator style={{ flex: 1 }} color={c.accent} />;
  const query = search.trim().toLowerCase();
  return (
    <FlatList
      data={people.filter((p) => !exclude.includes(p.id) && p.name.toLowerCase().includes(query))}
      keyExtractor={(p) => p.id}
      extraData={selected}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, width: '100%', maxWidth: 560, alignSelf: 'center' }}
      ListHeaderComponent={
        <>
          {header}
          <SearchField label="Search people" value={search} onChangeText={setSearch} />
        </>
      }
      ListEmptyComponent={
        query ? <Empty title="No matches" message="Try another name." />
          : <Empty title="Nobody here yet" message="People appear here once they create an account." />
      }
      renderItem={({ item }) => {
        const on = selected.includes(item.id);
        return (
          <Row
            left={<Avatar name={item.name} image={item.avatar_url} online={online.has(item.id)} />}
            title={item.name}
            onPress={() => onToggle(item.id)}
            right={
              <View
                accessible accessibilityLabel={on ? 'Selected' : 'Not selected'}
                style={{
                  width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
                  borderWidth: on ? 0 : 1.5, borderColor: c.tick, backgroundColor: on ? c.accent : undefined,
                }}
              >
                {on ? <Icon name="check" size={16} width={2} color={c.onAccent} /> : null}
              </View>
            }
          />
        );
      }}
    />
  );
}
